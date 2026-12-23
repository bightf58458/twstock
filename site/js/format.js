export function fmtNum(v, d) {
  if (v == null || Number.isNaN(v)) return '-';
  const digits = d ?? (Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2);
  return Number(v).toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtPrice(v) {
  if (v == null) return '-';
  const a = Math.abs(v);
  return fmtNum(v, a >= 1000 ? (Number.isInteger(v) ? 0 : 2) : 2);
}

export function fmtVol(v) {
  if (v == null || Number.isNaN(v)) return '-';
  return Math.round(v).toLocaleString('zh-TW');
}

// 金額（元）-> 億
export function fmtYi(v, d = 2) {
  if (v == null) return '-';
  return (v / 1e8).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtSigned(v, f = fmtNum) {
  if (v == null) return '-';
  return (v > 0 ? '+' : '') + f(v);
}

export const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// 'YYYY-MM-DD…' → 'MM/DD…'（保留後面的時間）
export const md = (s) => String(s ?? '').slice(5).replace('-', '/');
// 'YYYY-MM-DD' → 'YYYY/MM/DD'（字串裡出現的都換，只用在顯示）
export const ymd = (s) => String(s ?? '').replace(/(\d{4})-(\d{2})-(\d{2})/g, '$1/$2/$3');
