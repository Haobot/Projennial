'use strict';

/**
 * dshBridge.js —— 桌面实例侧的「DSH 当前模型」桥接。
 *
 * DSH 插件在客户端模式下不再内嵌启动一份 Projennial 服务；它仍是 DSH 专有能力的提供者：
 * 用 DSH 当前默认模型（ctx.llm.stream）做灵感归类。插件进程会在 127.0.0.1 上起一个
 * 仅本机可连的小 HTTP 服务，并把地址 + 随机 token 写成描述文件：
 *
 *   <instance.json 同目录>/dsh-inspiration-bridge.json
 *   { url, token, pid, startedAt }
 *
 * 本模块读这份描述文件，把桌面实例里的「灵感 AI」接到 DSH 的模型上。
 * 没有描述文件 / 文件过期 / 调用失败 → 调用方回退到原本的 api/cli/manual 设置。
 *
 * 安全边界：
 *   - 只接受 http + 回环地址（127.0.0.1 / localhost / ::1）的 url；
 *   - 每次请求带描述文件里的随机 token；
 *   - 描述文件由插件以 0600 写入，token 不进日志 / API 输出；
 *   - 不把 token / prompt 写到日志里。
 *
 * 环境变量：
 *   PM_DSH_BRIDGE_FILE  覆盖描述文件路径（测试用）
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const instance = require('./instance');

const DEFAULT_BASENAME = 'dsh-inspiration-bridge.json';

function file() {
  return process.env.PM_DSH_BRIDGE_FILE || path.join(path.dirname(instance.file()), DEFAULT_BASENAME);
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

/**
 * 读 DSH 插件发布的桥接描述。任何异常 / 不完整 / 非回环地址 → null。
 * 不抛异常：桌面实例在没有 DSH 时也能照常工作。
 */
function readDescriptor() {
  let raw;
  try { raw = fs.readFileSync(file(), 'utf8'); } catch (e) { return null; }
  let obj = null;
  try { obj = JSON.parse(raw); } catch (e) { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const token = typeof obj.token === 'string' ? obj.token.trim() : '';
  if (!token) return null;
  let u;
  try { u = new URL(String(obj.url || '')); } catch (e) { return null; }
  if (u.protocol !== 'http:' || !isLoopbackHost(u.hostname)) return null;
  const pid = Number(obj.pid);
  if (Number.isInteger(pid) && pid > 0) {
    try { if (!instance.isPidAlive(pid)) return null; } catch (e) { return null; }
  }
  return { url: u.origin, token, pid: Number.isInteger(pid) ? pid : 0, startedAt: String(obj.startedAt || '') };
}

function httpJson(desc, method, apiPath, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, v) => { if (!settled) { settled = true; fn(v); } };
    let u;
    try { u = new URL(apiPath, desc.url); } catch (e) { return finish(reject, new Error('DSH 桥接地址不合法')); }
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = { 'x-projennial-bridge-token': desc.token, Accept: 'application/json' };
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    let req;
    try {
      req = http.request(u, { method: method, headers: headers }, (res) => {
        let size = 0;
        const chunks = [];
        res.on('data', (c) => {
          size += c.length;
          if (size > 4 * 1024 * 1024) { try { req.destroy(); } catch (e) { } finish(reject, new Error('DSH 桥接响应过大')); return; }
          chunks.push(c);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let j = null;
          try { j = JSON.parse(text); } catch (e) { j = null; }
          if (res.statusCode < 200 || res.statusCode >= 300 || !j || j.ok !== true) {
            const msg = (j && j.error) ? String(j.error) : ('HTTP ' + res.statusCode);
            return finish(reject, new Error('DSH 桥接返回错误：' + msg));
          }
          finish(resolve, j.data);
        });
      });
    } catch (e) { return finish(reject, e); }
    req.setTimeout(timeoutMs || 5000, () => { try { req.destroy(); } catch (e) { } finish(reject, new Error('DSH 桥接超时')); });
    req.on('error', (e) => finish(reject, e));
    if (payload) req.write(payload);
    req.end();
  });
}

/** 取 DSH 当前模型信息（与 DSH 插件 createInspirationAi().info() 返回同形）。 */
async function info() {
  const d = readDescriptor();
  if (!d) throw new Error('没有可用的 DSH 模型桥接');
  const data = await httpJson(d, 'GET', '/info', undefined, 3000);
  return data && typeof data === 'object' ? data : {};
}

/** 用 DSH 当前模型做一次纯文本归类请求。 */
async function generate(prompt) {
  const d = readDescriptor();
  if (!d) throw new Error('没有可用的 DSH 模型桥接');
  const data = await httpJson(d, 'POST', '/generate', { prompt: String(prompt == null ? '' : prompt) }, 240000);
  return data && typeof data === 'object' ? data : { ok: false, error: 'DSH 桥接未返回结果' };
}

/** 给 server/routes/api.js 用：与 app.inspirationAi 同形状的 provider。 */
function provider() {
  return { channel: 'dsh', info, generate };
}

module.exports = { file, readDescriptor, info, generate, provider };
