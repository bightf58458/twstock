// 讀取 GitHub Actions 產生的靜態 JSON（data/）。找不到資料時改用示範資料。
import { demo } from './demo.js';

const params = new URLSearchParams(location.search);
const BASE = (params.get('data') || 'data/').replace(/\/?$/, '/');
let meta, isDemo = params.get('demo') === '1';
const cache = new Map();

async function init() {
  if (meta) return meta;
  if (!isDemo) {
    try {
      const r = await fetch(BASE + 'meta.json', { cache: 'no-cache' });
      if (r.ok) meta = await r.json(); else isDemo = true;
    } catch { isDemo = true; }
  }
  if (isDemo) meta = demo('meta.json');
  return meta;
}

export async function getMeta() { return init(); }
export const demoMode = () => isDemo;

export async function load(path) {
  await init();
  if (cache.has(path)) return cache.get(path);
  const p = (async () => {
    if (isDemo) return demo(path);
    const r = await fetch(`${BASE}${path}?v=${encodeURIComponent(meta.updated || '')}`);
    if (!r.ok) throw new Error(r.status === 404 ? '查無此股票的資料' : `讀取失敗（${r.status}）`);
    return r.json();
  })();
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p;
}

// 個股：把欄位陣列轉成物件
export async function loadStock(code) {
  const s = await load(`stock/${code}.json`);
  if (!s._rows) {
    const map = { d: 'date', o: 'open', h: 'high', l: 'low', c: 'close', chg: 'change', v: 'volume', amt: 'amount' };
    const keys = s.cols.map((k) => map[k] || k);
    s._rows = s.rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]])));
    s._weeks = (s.holding?.weeks || []).map((w) => Object.fromEntries(s.holding.cols.map((k, i) => [k, w[i]])));
    s._fin = (s.fin?.rows || []).map((w) => Object.fromEntries(s.fin.cols.map((k, i) => [k, w[i]])));
    s._revenue = (s.revenue?.rows || []).map((w) => Object.fromEntries(s.revenue.cols.map((k, i) => [k, w[i]])));
  }
  return s;
}
