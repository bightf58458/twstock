// 讀取 GitHub Actions 產生的靜態 JSON（data/）。找不到資料時改用示範資料。
import { demo } from './demo.js';
import { isUS } from './market.js';
import { readPrivate } from './sync.js';

const params = new URLSearchParams(location.search);
const BASE = (params.get('data') || 'data/').replace(/\/?$/, '/');
let meta, isDemo = params.get('demo') === '1', usError = null;
const cache = new Map();

// 台股：公開網站上的 data/；美股：私人儲存庫 usdata 分支的 us/（示範模式則用示範資料）
async function init() {
  if (meta) return meta;
  if (!isDemo) {
    try {
      const r = await fetch(BASE + 'meta.json', { cache: 'no-cache' });
      if (r.ok) meta = await r.json(); else isDemo = true;
    } catch { isDemo = true; }
  }
  if (isDemo) meta = demo('meta.json');
  else if (isUS) {
    try { meta = await readPrivate('us/meta.json'); } catch (e) { usError = e; meta = { updated: '', latest: '', market: 'us' }; }
  }
  return meta;
}
export const usDataError = () => usError;

export async function getMeta() { return init(); }
export const demoMode = () => isDemo;

export async function load(path) {
  await init();
  if (cache.has(path)) return cache.get(path);
  const p = (async () => {
    if (isDemo) return demo(path);
    if (isUS) { if (usError) throw usError; return readPrivate('us/' + path); }
    const r = await fetch(`${BASE}${path}?v=${encodeURIComponent(meta.updated || '')}`);
    if (!r.ok) throw new Error(r.status === 404 ? '查無此股票的資料' : `讀取失敗（${r.status}）`);
    return r.json();
  })();
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p;
}

// 美股模式下仍要讀台股公開資料時（例如美國經濟數據行事曆）
export async function loadTW(path) {
  await init();
  if (isDemo) return demo(path, 'tw');
  const r = await fetch(`${BASE}${path}`);
  if (!r.ok) throw new Error(`讀取失敗（${r.status}）`);
  return r.json();
}

// 台股模式讀美股資料（例如資產走勢比較費半）：美股資料只在使用者的私人儲存庫
export async function loadUS(path) {
  await init();
  if (isDemo) return demo(path, 'us');
  return readPrivate('us/' + path);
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
