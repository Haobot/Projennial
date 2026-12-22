#!/usr/bin/env node
/**
 * settings-gear-icon.js —— 「设置」齿轮图标几何回归（零依赖 / 纯 Node）。
 *
 * 2026-12-22 的缺陷：侧栏设置导航的齿轮 path 是一段被改坏的压缩路径
 * （含 H1、非对称的齿和偏移的中心），在 20px 的 viewBox 里被裁掉一块。
 * 之后改用 Feather icons 的标准 settings 齿轮路径（8 齿、关于 12,12 对称）。
 *
 * 本脚本不依赖浏览器：把 path 的 M/L/H/V/A/Z 采样成点，直接量：
 *   - 包围盒居中于 viewBox 中心 (12,12)，含 0.9 描边后仍在 24×24 内（无裁切）
 *   - 左右 / 上下镜像对称，以及 45° 旋转对称（8 齿）
 *   - 侧栏和移动端底部 Tab 使用同一段齿轮路径，且 SVG 以 viewBox 等比缩放
 *
 * 用法：node tests/settings-gear-icon.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n\u2500\u2500 ' + t + ' \u2500\u2500'); }

/** 从 HTML 里取出某个导航项的 <svg> 段（设置项）。 */
function settingsBlock(attr) {
  const re = attr === 'nav'
    ? /<div class="nav-item" data-view="settings">([\s\S]*?)<\/div>/
    : /<button class="tab-item" data-view="settings">([\s\S]*?)<\/button>/;
  const m = html.match(re);
  return m ? m[1] : '';
}
function pathD(block) {
  const m = block.match(/<path\s+d="([^"]+)"/);
  return m ? m[1] : '';
}

/** 把只含 M/L/H/V/A/Z 的 path 采样为 { points, minX, maxX, minY, maxY }。 */
function samplePath(d, step) {
  const STEP = step || 0.05;
  const tok = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
  const pts = [];
  const add = (px, py) => pts.push([px, py]);
  const num = () => parseFloat(tok[i++]);
  const lineTo = (nx, ny) => {
    const len = Math.hypot(nx - x, ny - y);
    const n = Math.max(1, Math.ceil(len / STEP));
    for (let k = 1; k <= n; k++) add(x + (nx - x) * k / n, y + (ny - y) * k / n);
    x = nx; y = ny;
  };
  const arcTo = (rx, ry, rotDeg, large, sweep, nx, ny) => {
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry) { lineTo(nx, ny); return; }
    const phi = rotDeg * Math.PI / 180, c = Math.cos(phi), s = Math.sin(phi);
    const dx = (x - nx) / 2, dy = (y - ny) / 2;
    const x1p = c * dx + s * dy, y1p = -s * dx + c * dy;
    const lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
    if (lam > 1) { const f = Math.sqrt(lam); rx *= f; ry *= f; }
    const nume = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, nume / den));
    const cxp = coef * rx * y1p / ry, cyp = -coef * ry * x1p / rx;
    const cx = c * cxp - s * cyp + (x + nx) / 2, cy = s * cxp + c * cyp + (y + ny) / 2;
    const ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry;
    const vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry;
    const theta = Math.atan2(uy, ux);
    let delta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    if (sweep && delta < 0) delta += Math.PI * 2;
    if (!sweep && delta > 0) delta -= Math.PI * 2;
    const n = Math.max(8, Math.ceil(Math.abs(delta) * Math.max(rx, ry) / STEP));
    for (let k = 1; k <= n; k++) {
      const t = theta + delta * k / n;
      add(cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c);
    }
    x = nx; y = ny;
  };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++];
    const up = cmd.toUpperCase(), rel = cmd !== up;
    if (up === 'Z') { x = sx; y = sy; add(x, y); cmd = ''; continue; }
    if (up === 'M' || up === 'L') {
      const a = num(), b = num();
      const nx = rel ? x + a : a, ny = rel ? y + b : b;
      if (up === 'M') { x = nx; y = ny; sx = x; sy = y; add(x, y); cmd = rel ? 'l' : 'L'; }
      else lineTo(nx, ny);
    } else if (up === 'H') { lineTo(rel ? x + num() : num(), y); }
    else if (up === 'V') { lineTo(x, rel ? y + num() : num()); }
    else if (up === 'A') {
      const rx = num(), ry = num(), rot = num(), large = num() ? 1 : 0, sweep = num() ? 1 : 0;
      const a = num(), b = num();
      arcTo(rx, ry, rot, large, sweep, rel ? x + a : a, rel ? y + b : b);
    } else throw new Error('unsupported path command: ' + cmd);
  }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { points: pts, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** 最大对称误差：把每个采样点按 fn 变换后，量它到最邻近采样点的距离。 */
function maxSymmetryError(pts, fn) {
  let worst = 0;
  for (let a = 0; a < pts.length; a += 3) {
    const q = fn(pts[a][0], pts[a][1]);
    let min = Infinity;
    for (let b = 0; b < pts.length; b++) {
      const dx = pts[b][0] - q[0], dy = pts[b][1] - q[1];
      const dd = dx * dx + dy * dy;
      if (dd < min) min = dd;
    }
    if (Math.sqrt(min) > worst) worst = Math.sqrt(min);
  }
  return worst;
}

function analyze(d) {
  const s = samplePath(d);
  const cx = (s.minX + s.maxX) / 2, cy = (s.minY + s.maxY) / 2;
  return {
    ...s,
    cx, cy,
    rot45: maxSymmetryError(s.points, (x, y) => {
      const c = Math.SQRT1_2, dx = x - 12, dy = y - 12;
      return [12 + dx * c - dy * c, 12 + dx * c + dy * c];
    }),
    mirX: maxSymmetryError(s.points, (x, y) => [24 - x, y]),
    mirY: maxSymmetryError(s.points, (x, y) => [x, 24 - y])
  };
}

(function main() {
  const navBlock = settingsBlock('nav');
  const tabBlock = settingsBlock('tab');
  const navD = pathD(navBlock), tabD = pathD(tabBlock);
  // Feather 原始路径坐标舍入带来 ~0.16 的镜像残差（24 视窗，约 0.13px@20px），
  // 属于肉眼不可见的亚像素差；几何判定留 0.2 容差。45° 旋转对称误差更小。
  const TOL_ROT = 0.15, TOL_MIR = 0.2;

  section('1. 设置导航齿轮存在于侧栏与移动端 Tab');
  ok('侧栏设置项含齿轮 SVG（viewBox 0 0 24 24，20px）', /<svg[^>]*width="20"[^>]*height="20"[^>]*viewBox="0 0 24 24"/.test(navBlock), navBlock.slice(0, 120).replace(/\s+/g, ' '));
  ok('移动端设置 Tab 含齿轮 SVG（viewBox 0 0 24 24，21px）', /<svg[^>]*width="21"[^>]*height="21"[^>]*viewBox="0 0 24 24"/.test(tabBlock));
  ok('两处都保留中心圆（12,12）且使用 1.8 描边', /<circle cx="12" cy="12" r="3\.2"\s*\/>/.test(navBlock) && /<circle cx="12" cy="12" r="3\.2"\s*\/>/.test(tabBlock) && navBlock.includes('stroke-width="1.8"') && tabBlock.includes('stroke-width="1.8"'));
  ok('侧栏与移动端使用同一段齿轮路径（同源，缩放一致）', !!navD && navD === tabD, navD.length + ' / ' + tabD.length);
  ok('旧破损路径（H1 越界、非对称齿轮）已移除', !html.includes('M19.4 15a1.7 1.7') && !html.includes('M12 2v3M12 19v3'));

  section('2. 齿轮路径：完整、对称、不裁切');
  const a = analyze(navD);
  ok('包围盒关于 (12,12) 居中（容差 0.05）', Math.abs(a.cx - 12) <= 0.05 && Math.abs(a.cy - 12) <= 0.05, 'center=' + a.cx.toFixed(3) + ',' + a.cy.toFixed(3));
  ok('含 0.9 描边后完整落在 24×24 viewBox 内（无裁切）', a.minX - 0.9 >= -0.001 && a.maxX + 0.9 <= 24.001 && a.minY - 0.9 >= -0.001 && a.maxY + 0.9 <= 24.001, '[' + a.minX.toFixed(2) + '..' + a.maxX.toFixed(2) + ']×[' + a.minY.toFixed(2) + '..' + a.maxY.toFixed(2) + ']');
  ok('上下镜像对称（最大误差 < ' + TOL_MIR + '）', a.mirY < TOL_MIR, a.mirY.toFixed(3));
  ok('左右镜像对称（最大误差 < ' + TOL_MIR + '）', a.mirX < TOL_MIR, a.mirX.toFixed(3));
  ok('45° 旋转对称 → 8 齿等距、不缺齿（最大误差 < ' + TOL_ROT + '）', a.rot45 < TOL_ROT, a.rot45.toFixed(3));
  ok('路径为矢量 viewBox（不依赖固定像素），缩放/DPI 一致', /viewBox="0 0 24 24"/.test(navBlock) && /viewBox="0 0 24 24"/.test(tabBlock));

  console.log('\n' + '='.repeat(46));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  console.log('='.repeat(46));
  process.exit(fail ? 1 : 0);
})();
