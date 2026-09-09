/**
 * csv.js —— 零依赖 CSV 解析与序列化
 *
 * 设计约束（来自 docs/02-数据字典.md）：
 *  - 分隔符 , 引号 "  换行 \r\n
 *  - 输出 UTF-8 BOM，保证 Excel 打开中文不乱码
 *  - 解析容错：引号未闭合、列数不齐、坏行跳过而不整体失败
 */

const BOM = '\uFEFF';

/**
 * 解析 CSV 文本为二维数组
 * @param {string} text
 * @returns {string[][]}
 */
function parse(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  // 去掉 BOM
  let s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = s.length;

  while (i < n) {
    const ch = s[i];

    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }

    if (ch === '"') { inQuotes = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') {
      // \r\n 或单独 \r 都视为换行
      if (s[i + 1] === '\n') i++;
      row.push(field); field = ''; rows.push(row); row = []; i++; continue;
    }
    if (ch === '\n') {
      row.push(field); field = ''; rows.push(row); row = []; i++; continue;
    }
    field += ch; i++;
  }
  // 末尾未闭合引号：容错，直接收尾
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);

  // 过滤全空行
  return rows.filter(r => !(r.length === 1 && r[0].trim() === ''));
}

/**
 * 转义单个字段
 * @param {*} v
 * @returns {string}
 */
function escape(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // 统一换行，避免裸换行破坏结构
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/**
 * 序列化为 CSV 文本（含 BOM）
 * @param {string[]} headers
 * @param {Object[]} rows
 * @returns {string}
 */
function stringify(headers, rows) {
  const lines = [headers.map(escape).join(',')];
  for (const r of rows) {
    lines.push(headers.map(h => escape(r[h])).join(','));
  }
  return BOM + lines.join('\r\n') + '\r\n';
}

/**
 * 二维数组 → 对象数组（首行为表头）
 * @param {string[][]} table
 * @returns {Object[]}
 */
function toObjects(table) {
  if (!table || table.length === 0) return [];
  const headers = table[0].map(h => String(h || '').trim());
  const out = [];
  for (let i = 1; i < table.length; i++) {
    const raw = table[i];
    if (!raw) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c] || ('_col' + c)] = raw[c] === undefined ? '' : raw[c];
    }
    out.push(obj);
  }
  return out;
}

/**
 * 对象数组 → 二维数组
 */
function fromObjects(headers, rows) {
  const out = [headers.slice()];
  for (const r of rows) out.push(headers.map(h => (r[h] === undefined || r[h] === null ? '' : r[h])));
  return out;
}

module.exports = { parse, stringify, escape, toObjects, fromObjects, BOM };
