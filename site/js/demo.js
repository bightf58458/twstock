import { demoUS } from './demo-us.js';
import { MKT } from './market.js';

// 示範資料：網站還沒有真實資料（例如本機直接開啟或預覽）時使用。所有數字皆為隨機產生，不代表真實行情。

const STOCKS = [
  ['2330', '台積電', 'twse', '半導體業', 1450, 25.9e9], ['2317', '鴻海', 'twse', '其他電子業', 220, 13.9e9],
  ['2454', '聯發科', 'twse', '半導體業', 1400, 1.6e9], ['2308', '台達電', 'twse', '電子零組件業', 820, 2.6e9],
  ['2382', '廣達', 'twse', '電腦及週邊設備業', 300, 3.9e9], ['2881', '富邦金', 'twse', '金融保險業', 90, 13.7e9],
  ['2882', '國泰金', 'twse', '金融保險業', 65, 14.7e9], ['2891', '中信金', 'twse', '金融保險業', 42, 19.5e9],
  ['2412', '中華電', 'twse', '通信網路業', 132, 7.8e9], ['2303', '聯電', 'twse', '半導體業', 48, 12.5e9],
  ['3711', '日月光投控', 'twse', '半導體業', 160, 4.4e9], ['2603', '長榮', 'twse', '航運業', 210, 2.1e9],
  ['2609', '陽明', 'twse', '航運業', 70, 3.5e9], ['3008', '大立光', 'twse', '光電業', 2400, 0.13e9],
  ['1301', '台塑', 'twse', '塑膠工業', 45, 6.4e9], ['1303', '南亞', 'twse', '塑膠工業', 40, 7.9e9],
  ['2002', '中鋼', 'twse', '鋼鐵工業', 21, 15.7e9], ['2357', '華碩', 'twse', '電腦及週邊設備業', 600, 0.74e9],
  ['3231', '緯創', 'twse', '電腦及週邊設備業', 110, 2.9e9], ['2345', '智邦', 'twse', '通信網路業', 900, 0.56e9],
  ['0050', '元大台灣50', 'twse', 'ETF', 62, 15e9], ['006208', '富邦台50', 'twse', 'ETF', 130, 3e9], ['00981A', '主動統一台股增長', 'twse', 'ETF', 18, 8e9], ['0056', '元大高股息', 'twse', 'ETF', 36, 30e9], ['00878', '國泰永續高股息', 'twse', 'ETF', 21, 40e9],
  ['6488', '環球晶', 'tpex', '半導體業', 420, 0.48e9], ['5483', '中美晶', 'tpex', '半導體業', 110, 0.59e9],
  ['3105', '穩懋', 'tpex', '半導體業', 160, 0.42e9], ['8299', '群聯', 'tpex', '半導體業', 700, 0.2e9],
  ['3293', '鈊象', 'tpex', '文化創意業', 850, 0.14e9], ['5274', '信驊', 'tpex', '半導體業', 5200, 0.04e9],
  ['6274', '台燿', 'tpex', '電子零組件業', 260, 0.27e9], ['3529', '力旺', 'tpex', '半導體業', 2300, 0.07e9],
  ['2408', '南亞科', 'twse', '半導體業', 60, 3.1e9], ['2344', '華邦電', 'twse', '半導體業', 25, 4.5e9],
  ['3363', '上詮', 'tpex', '通信網路業', 250, 0.1e9], ['4979', '華星光', 'tpex', '通信網路業', 180, 0.13e9],
  ['6214', '精誠', 'twse', '資訊服務業', 90, 0.27e9],
];
// 示範用的細分族群標籤（真實資料來自櫃買中心產業價值鏈資訊平台）
const TAGS = {
  2330: ['半導體', '晶圓代工', 'AI'], 2454: ['半導體', 'IC設計', '網通', 'AI'], 2303: ['半導體', '晶圓代工'], 3711: ['半導體', '封測'],
  2382: ['AI', '電腦週邊', '雲端運算'], 3231: ['AI', '電腦週邊', '雲端運算'], 2357: ['電腦週邊', 'AI'], 2345: ['通信網路', '網通', '光通訊'],
  2412: ['通信網路', '電信'], 2308: ['被動元件', 'AI'], 6488: ['半導體'], 5483: ['半導體'], 3105: ['半導體', '光通訊', '無線通訊'],
  8299: ['半導體', 'IC設計', '記憶體'], 5274: ['半導體', 'IC設計', 'AI'], 3529: ['半導體', 'IP/ASIC'], 6274: ['PCB'],
  2408: ['半導體', '記憶體'], 2344: ['半導體', '記憶體'], 3363: ['通信網路', '光通訊'], 4979: ['通信網路', '光通訊'], 6214: ['軟體服務', '資安', '雲端運算'],
};
const LABELS = { 1: '1-999股', 2: '1-5張', 3: '5-10張', 4: '10-15張', 5: '15-20張', 6: '20-30張', 7: '30-40張', 8: '40-50張', 9: '50-100張', 10: '100-200張', 11: '200-400張', 12: '400-600張', 13: '600-800張', 14: '800-1000張', 15: '1000張以上' };

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
const tick = (p) => { const t = p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5; return +(Math.round(p / t) * t).toFixed(2); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const DATES = (() => {
  const out = [], d = new Date();
  d.setDate(d.getDate() - 1);
  while (out.length < 500) { if (d.getDay() % 6) out.push(iso(d)); d.setDate(d.getDate() - 1); }
  return out.reverse();
})();
const cache = {};

function stock(code) {
  if (cache[code]) return cache[code];
  const s = STOCKS.find((x) => x[0] === code);
  if (!s) return null;
  const r = rng(hash(code));
  let p = s[4] * (0.55 + r() * 0.3), drift = 0;
  let mbal = Math.round(3000 + r() * 30000), mlim = Math.round(mbal * (3 + r() * 6)), sbal = Math.round(mbal * 0.06), qp = 20 + r() * 55, sbl = Math.round(2000 + r() * 20000);
  const basePE = 10 + r() * 25, baseDY = 1 + r() * 5, basePB = 1 + r() * 5;
  const etf = code.startsWith('00');
  const rows = DATES.map((date, i) => {
    if (i % 35 === 0) drift = (r() - 0.45) * 0.007;
    const prev = p, ret = drift + (r() - 0.5) * 0.04;
    const o = tick(prev * (1 + (r() - 0.5) * 0.015));
    const c = tick(Math.max(prev * 0.9, Math.min(prev * 1.1, prev * (1 + ret))));
    const h = tick(Math.max(o, c) * (1 + r() * 0.015)), l = tick(Math.min(o, c) * (1 - r() * 0.015));
    p = c;
    const v = Math.round((s[5] / 1000) * (0.0008 + r() * 0.004) * (1 + Math.abs(ret) * 25)); // 依發行股數換算的日換手率約 0.1%～1%
    const fi = Math.round(ret * 120000 + (r() - 0.5) * 6000), it = Math.round((r() - 0.45) * 1500), dl = Math.round((r() - 0.5) * 2000);
    const mb = Math.round(r() * 1500), ms = Math.round(r() * 1500);
    mbal = Math.max(1500, mbal + mb - ms); sbal = Math.max(0, Math.round(mbal * (0.04 + r() * 0.04)));
    const sb = Math.round(r() * 200), ss = Math.round(r() * 220);
    qp = Math.min(90, Math.max(5, qp + fi / 200000)); sbl = Math.max(0, sbl + Math.round((r() - 0.5) * 600));
    const k = 1 + Math.sin(i / 60) * 0.15;
    return [date, o, h, l, c, +(c - prev).toFixed(2), v, Math.round(v * 1000 * c), fi, it, dl, fi + it + dl, mb, ms, mbal, sb, ss, sbal, Math.round(r() * 100),
      +qp.toFixed(2), sbl, Math.round(v * (0.15 + r() * 0.3)), etf ? null : +(basePE * k * c / s[4]).toFixed(2), etf ? null : +(basePB * c / s[4]).toFixed(2), etf ? null : +(baseDY / k).toFixed(2), mlim];
  });
  const fridays = DATES.filter((d) => new Date(d).getDay() === 5).slice(-26);
  let big = 50 + r() * 35, holders = Math.round(30000 + r() * 600000);
  const weeks = [], levels = {};
  fridays.forEach((d, i) => {
    big = Math.min(92, Math.max(25, big + (r() - 0.48) * 0.7));
    holders = Math.round(holders * (1 + (r() - 0.5) * 0.02));
    const b1000 = big * 0.86, small = (100 - big) * 0.7;
    weeks.push([d, holders, +big.toFixed(2), +b1000.toFixed(2), +small.toFixed(2)]);
    if (i >= fridays.length - 2) {
      const pct = [3, 14, 6, 4, 3, 4, 3, 2, 8, 7, 6].map((x) => x * (0.85 + r() * 0.3));
      const sum = pct.reduce((a, b) => a + b, 0);
      const rest = pct.map((x) => (x / sum) * (100 - big));
      const all = [...rest, big * 0.06, big * 0.04, big * 0.04, b1000];
      const hw = [62, 28, 5, 1.6, 0.9, 0.8, 0.4, 0.25, 0.4, 0.2, 0.1, 0.03, 0.015, 0.01, 0.02];
      levels[d] = all.map((x, j) => [j + 1, Math.round((holders * hw[j]) / 100), 0, +x.toFixed(2)]);
    }
  });
  let rev = s[4] * s[5] * 0.00002 * (0.8 + r() * 0.4);
  const revenue = [];
  const now = new Date();
  for (let m = 25; m >= 1; m--) {
    const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const prevRev = rev;
    rev = rev * (1 + (r() - 0.45) * 0.15);
    revenue.push([iso(d).slice(0, 7), Math.round(rev), +(((rev - prevRev) / prevRev) * 100).toFixed(2), +((r() - 0.35) * 60).toFixed(2), +((r() - 0.35) * 40).toFixed(2), null]);
  }
  scenario(code, rows);
  // 財報（單季、千元）：近 24 季
  const fin = [];
  if (!etf) {
    const lastQ = Math.floor(now.getMonth() / 3) - (now.getMonth() % 3 === 0 && now.getDate() < 15 ? 1 : 0);
    let qy = now.getFullYear(), qq = lastQ;
    if (qq <= 0) { qy--; qq += 4; }
    let qrev = rev * 3 * 0.7, gm = 0.3 + r() * 0.25;
    const list = [];
    for (let k = 0; k < 24; k++) { list.unshift([qy, qq]); qq--; if (!qq) { qq = 4; qy--; } }
    for (const [y, q] of list) {
      qrev *= 1 + (r() - 0.42) * 0.12; gm = Math.min(0.75, Math.max(0.08, gm + (r() - 0.48) * 0.03));
      const om = gm - 0.08 - r() * 0.05, nm = om * (0.8 + r() * 0.15);
      const ni = qrev * nm;
      fin.push([`${y}Q${q}`, Math.round(qrev), Math.round(qrev * gm), Math.round(qrev * om), Math.round(ni), +((ni * 1000) / s[5]).toFixed(2)]);
    }
  }
  // 除權息：季配／半年配／年配，殖利率約 2%～6%
  const per = { '2330': 63, '0056': 63, '00878': 63, '0050': 126, '006208': 126 }[code] || 250;
  const yld = etf ? (code === '0050' || code === '006208' ? 0.025 : 0.06) : 0.015 + r() * 0.03;
  const div = [];
  for (let i = rows.length - 1 - Math.floor(r() * per); i > 0; i -= per) div.unshift([rows[i][0], +((rows[i - 1][4] * yld * per) / 250).toFixed(4), !etf && r() < 0.15 ? 50 : 0]);
  if (code === '2330') div.push([iso(new Date(Date.now() + 2 * 864e5)), 5, 0]);
  if (code === '6488') div.push([iso(new Date(Date.now() + 9 * 864e5)), 4, 0]);
  // 歷史重大訊息（K 線標記示範）：每季法說會、每年股東會，偶爾籌資公告
  const ev = [];
  if (!etf) {
    for (let i = rows.length - 30; i > 0; i -= 63) ev.unshift([rows[i][0], 'conf', '法人說明會', '說明營運概況與財務數字']);
    for (let i = rows.length - 120; i > 0; i -= 250) ev.unshift([rows[i][0], 'agm', '股東常會', '承認財報、盈餘分配']);
    if (r() < 0.4 && rows.length > 90) ev.push([rows[rows.length - 80][0], 'cb', '董事會決議發行可轉換公司債', '用於充實營運資金']);
    ev.sort((x, y) => (x[0] > y[0] ? 1 : -1));
  }
  return (cache[code] = {
    div,
    ev,
    info: { code, name: s[1], market: s[2], industry: s[3], issued_shares: s[5], tags: TAGS[code] || [] },
    cols: ['d', 'o', 'h', 'l', 'c', 'chg', 'v', 'amt', 'fi', 'it', 'dl', 'tot', 'mb', 'ms', 'mbal', 'sb', 'ss', 'sbal', 'off', 'qp', 'sblb', 'dtv', 'pe', 'pb', 'dy', 'mlim'],
    rows: etf ? rows.map((x) => x) : rows,
    holding: { cols: ['d', 'holders', 'big400', 'big1000', 'small50'], weeks: etf ? [] : weeks, levels: etf ? {} : levels, labels: LABELS },
    revenue: { cols: ['ym', 'rev', 'mom', 'yoy', 'cum_yoy', 'note'], rows: etf ? [] : revenue },
    fin: { cols: ['yq', 'rev', 'gp', 'op', 'ni', 'eps'], unit: '千元', rows: fin },
  });
}

// 把最後幾根 K 棒改成指定漲跌幅（跌：收黑；漲：收紅）
function path(rows, rets) {
  const n = rows.length;
  rets.forEach((ret, k) => {
    const i = n - rets.length + k, row = rows[i], prev = rows[i - 1][4];
    const c = tick(prev * (1 + ret));
    const o = ret < 0 ? tick(prev * 1.004) : tick(prev * 0.997);
    row[1] = o; row[4] = c; row[5] = +(c - prev).toFixed(2);
    row[2] = tick(Math.max(o, c) * 1.003); row[3] = tick(Math.min(o, c) * 0.997);
    row[6] = Math.round(row[6] * (1 + Math.abs(ret) * 15)); row[7] = Math.round(row[6] * 1000 * c);
  });
}

// 示範情境：讓所有警示都會出現
function scenario(code, rows) {
  if (code === '2330') path(rows, [-0.06, -0.06, -0.06]);                       // 日／週／月日落、月線下彎跌破
  if (code === '2317') path(rows, [...Array(10).fill(0.015), -0.045]);            // KD 死亡交叉、日落
  if (code === '2454') {                                                           // 高檔爆量避雷針
    path(rows, Array(8).fill(0.015));
    const n = rows.length, sg = rows[n - 2], t = rows[n - 1], prev = rows[n - 3][4];
    const avgv = rows.slice(n - 7, n - 2).reduce((a, r) => a + r[6], 0) / 5;
    sg[1] = tick(prev * 1.02); sg[2] = tick(sg[1] * 1.05); sg[4] = tick(sg[1] * 0.995); sg[3] = tick(sg[4] * 0.997);
    sg[5] = +(sg[4] - prev).toFixed(2); sg[6] = Math.round(avgv * 3); sg[7] = Math.round(sg[6] * 1000 * sg[4]);
    t[1] = tick(sg[4] * 0.998); t[4] = tick(sg[4] * 0.975); t[2] = tick(t[1] * 1.002); t[3] = tick(t[4] * 0.997); t[5] = +(t[4] - sg[4]).toFixed(2);
  }
  if (code === '2454') {                                                           // 融資使用率 5 日減少 20%
    const base = rows.at(-7)[14];
    for (let k = 6; k >= 1; k--) rows.at(-k)[14] = Math.round(base * (1 - 0.04 * (7 - k)));
  }
  if (code === '6488') {                                                           // 創 52 週新高、日出
    const m = Math.max(...rows.slice(-253, -3).map((r) => r[4]));
    const tg = [m * 1.02, m * 1.045, m * 1.07];
    path(rows, tg.map((t, k) => t / (k ? tg[k - 1] : rows.at(-4)[4]) - 1));
  }
}

function index(idx) {
  const key = 'I' + idx;
  if (cache[key]) return cache[key];
  const r = rng(hash(key));
  let p = idx === 'TAIEX' ? 30000 : 250;
  cache[key] = { rows: DATES.map((d) => {
    const prev = p;
    p *= 1 + (r() - 0.47) * 0.02;
    const o = prev * (1 + (r() - 0.5) * 0.005);
    return [d, +o.toFixed(2), +(Math.max(o, p) * (1 + r() * 0.005)).toFixed(2), +(Math.min(o, p) * (1 - r() * 0.005)).toFixed(2), +p.toFixed(2), idx === 'TAIEX' ? Math.round((4 + r() * 6) * 1e11) : null];
  }) };
  // 示範情境：最後 4 天連跌，指數收在月線之下
  const R = cache[key].rows;
  // 大盤融資餘額（張）與外資、投信買賣超（億）
  let mb = idx === 'TAIEX' ? 8.4e6 : 3.1e6;
  R.forEach((row, i) => {
    mb = Math.round(mb * (1 + (r() - 0.5) * 0.01));
    const chg = i ? row[4] / R[i - 1][4] - 1 : 0;
    row.push(mb, +((chg * 9000 + (r() - 0.5) * 200) * (idx === 'TAIEX' ? 1 : 0.15)).toFixed(2), +(((r() - 0.45) * 60) * (idx === 'TAIEX' ? 1 : 0.3)).toFixed(2));
  });
  const ma = R.slice(-24, -4).reduce((a, r) => a + r[4], 0) / 20;
  [0.99, 0.975, 0.965, 0.96].forEach((f, k) => {
    const row = R[R.length - 4 + k], prev = R[R.length - 5 + k][4];
    const c = +(ma * f).toFixed(2), o = +(Math.max(prev, c) * 1.002).toFixed(2);
    row[1] = o; row[4] = c; row[2] = +(o * 1.002).toFixed(2); row[3] = +(c * 0.998).toFixed(2);
  });
  return cache[key];
}

function quotes() {
  const data = {};
  for (const [code, name, market, industry] of STOCKS) {
    const x = stock(code).rows.at(-1);
    data[code] = [name, market, industry, x[4], x[5], +((x[5] / (x[4] - x[5])) * 100).toFixed(2), x[6], x[7], TAGS[code] || []];
  }
  return { date: DATES.at(-1), cols: ['name', 'market', 'industry', 'close', 'chg', 'pct', 'vol', 'amt', 'tags'], data };
}

// 排行榜每列附上集保：股東人數、週增減、50 張以下%、週增減（百分點）
function withHold(ranks) {
  for (const k of Object.keys(ranks)) ranks[k] = ranks[k].map((r) => {
    const h = stock(r[0]).holding.weeks, a = h.at(-1), b = h.at(-2);
    return [...r.slice(0, 5), a ? a[1] : null, a && b ? a[1] - b[1] : null, a ? a[4] : null, a && b ? +(a[4] - b[4]).toFixed(2) : null];
  });
  return ranks;
}

function market() {
  const q = quotes().data;
  const all = Object.entries(q).map(([code, v]) => { const x = stock(code).rows.at(-1); return { code, name: v[0], ind: v[2], close: v[3], chg: v[4], pct: v[5], vol: v[6], amt: v[7], fi: x[8], it: x[9], dt: (x[21] / x[6]) * 100 }; });
  const top = (key, dir, val) => [...all].sort((a, b) => dir * (a[key] - b[key])).slice(0, 30).map((x) => [x.code, x.name, x.close, x.pct, val(x)]);
  const sec = {};
  for (const x of all) {
    if (x.ind === 'ETF') continue;
    const s = (sec[x.ind] ||= { name: x.ind, n: 0, up: 0, down: 0, amt: 0, w: 0 });
    s.n++; s.up += x.chg > 0; s.down += x.chg < 0; s.amt += x.amt; s.w += x.amt * x.pct;
  }
  const ix = (k) => { const rows = index(k).rows; const a = rows.at(-1), b = rows.at(-2); return { date: a[0], open: a[1], high: a[2], low: a[3], close: a[4], change: +(a[4] - b[4]).toFixed(2), change_pct: +(((a[4] - b[4]) / b[4]) * 100).toFixed(2) }; };
  return {
    date: DATES.at(-1), inst_date: DATES.at(-1),
    indices: { TAIEX: ix('TAIEX'), TPEX: ix('TPEX') },
    market: { amount: index('TAIEX').rows.at(-1)[5], dt_ratio_twse: 31.2, dt_ratio_tpex: 29.8 },
    sectors: Object.values(sec).map((s) => ({ name: s.name, n: s.n, up: s.up, down: s.down, amt: +(s.amt / 1e8).toFixed(1), pct: +(s.w / s.amt).toFixed(2) })).sort((a, b) => b.pct - a.pct),
    ranks: withHold({
      gainers: top('pct', -1, (x) => x.vol), losers: top('pct', 1, (x) => x.vol), volume: top('vol', -1, (x) => x.vol), amount: top('amt', -1, (x) => +(x.amt / 1e8).toFixed(2)),
      foreign_buy: top('fi', -1, (x) => x.fi), foreign_sell: top('fi', 1, (x) => x.fi), trust_buy: top('it', -1, (x) => x.it), trust_sell: top('it', 1, (x) => x.it),
      daytrade: top('dt', -1, (x) => +x.dt.toFixed(1)), qfii_up: top('fi', -1, (x) => +(x.fi / 20000).toFixed(2)),
      ...(() => {
        const w = all.filter((x) => !x.code.startsWith('00')).map((x) => { const h = stock(x.code).holding.weeks; return [x.code, x.name, x.close, x.pct, h.length > 1 ? +(h.at(-1)[3] - h.at(-2)[3]).toFixed(2) : 0]; }).sort((a, b) => b[4] - a[4]);
        return { big_buy: w.filter((x) => x[4] > 0), big_sell: w.filter((x) => x[4] < 0).reverse() };
      })(),
    }),
    limits: (() => {
      const grp = (x) => TAGS[x.code] || [x.ind];
      const ups = all.filter((x) => x.pct > 1.5 && x.ind !== 'ETF').slice(0, 6);
      const dns = all.filter((x) => x.pct < -1.5 && x.ind !== 'ETF').slice(0, 3);
      const by = (l) => Object.entries(l.reduce((a, x) => { grp(x).forEach((g) => (a[g] = (a[g] || 0) + 1)); return a; }, {})).sort((a, b) => b[1] - a[1]);
      const row = (x, p) => [x.code, x.name, grp(x).slice(0, 3).join('、'), x.close, p];
      return { up: ups.map((x) => row(x, 9.9)), down: dns.map((x) => row(x, -9.9)), up_by_ind: by(ups), down_by_ind: by(dns) };
    })(),
    // 族群漲跌：與真實資料相同算法（當日用公布漲跌，週／月用收盤比較，皆以成交值加權）
    sector_perf: { tag: Object.fromEntries([['d', 1], ['w', 5], ['m', 20]].map(([k, n]) => {
      const g = {};
      for (const x of all) {
        if (x.ind === 'ETF') continue;
        const R = stock(x.code).rows;
        const ret = n === 1 ? x.pct : (R.at(-1)[4] / R.at(-1 - n)[4] - 1) * 100;
        const amt = R.slice(-n).reduce((a, r) => a + r[7], 0);
        for (const t of TAGS[x.code] || [x.ind]) {
          const e = (g[t] ||= { name: t, w: 0, amt: 0, mem: [] });
          e.w += ret * amt; e.amt += amt; e.mem.push([x.code, x.name, +ret.toFixed(2)]);
        }
      }
      const rows = Object.values(g).filter((e) => e.mem.length >= 2).map((e) => {
        const m = e.mem.sort((a, b) => b[2] - a[2]);
        return { name: e.name, n: m.length, pct: +(e.w / e.amt).toFixed(2), leaders: m.slice(0, 3), laggards: m.slice(-3).reverse() };
      });
      return [k, rows.sort((a, b) => b.pct - a.pct)];
    })) },
    tag_sectors: (() => {
      const g = {};
      for (const x of all) for (const t of (x.ind === 'ETF' ? [] : TAGS[x.code] || [x.ind])) {
        const s2 = (g[t] ||= { name: t, n: 0, up: 0, down: 0, amt: 0, w: 0 });
        s2.n++; s2.up += x.chg > 0; s2.down += x.chg < 0; s2.amt += x.amt; s2.w += x.amt * x.pct;
      }
      const inds = new Set(all.map((x) => x.ind));
      const MAIN = new Set(['半導體', '通信網路', '被動元件', '連接器', '電腦週邊', 'PCB', 'AI', '雲端運算', '資安', '汽車', '金融', '航運交通', '鋼鐵', '石化塑膠', '電機機械', '製藥', '食品']);
      const rows = Object.values(g).filter((x) => x.n >= 2).map((x) => ({ name: x.name, n: x.n, up: x.up, down: x.down, amt: +(x.amt / 1e8).toFixed(1), pct: +(x.w / x.amt).toFixed(2), main: MAIN.has(x.name) || inds.has(x.name) }));
      // 示範：真實資料會有上百個細分族群，這裡補一些假的細分族群讓篩選功能有東西可看
      const rnd = rng(77);
      const extra = ['矽晶圓', '散熱模組', '伺服器', 'CoWoS', '矽光子', '機殼', '電源供應器', 'BMC', '高速傳輸', 'MLCC', '石英元件', '車用電子', '電動車', '充電樁', '低軌衛星', '無人機', '機器人', '工具機', '風電', '太陽能', '儲能', '重電', '生技新藥', '醫材', 'CDMO', '學名藥', '貨櫃航運', '散裝航運', '航空', '觀光', '營建', '水泥', '紡織', '機能布', '鞋業', '自行車', '遊戲', '電子商務', '數位支付', '資料中心', '邊緣運算', '感測器', 'LED', '面板', '觸控', '光學鏡頭', 'PCB 材料', 'ABF 載板', '測試介面', '探針卡', '設備', '特化', '氣體', '鋼構', '銅箔'];
      for (const name of extra) {
        if (rows.some((r) => r.name === name)) continue;
        const n = 3 + Math.floor(rnd() * 18), pct = +((rnd() - 0.5) * 8).toFixed(2);
        const up = Math.round(n * Math.min(1, Math.max(0, 0.5 + pct / 8 + (rnd() - 0.5) * 0.3))), down = Math.min(n - up, Math.round((n - up) * (0.7 + rnd() * 0.3)));
        rows.push({ name, n, up, down, amt: +(5 + rnd() * 300).toFixed(1), pct, main: false });
      }
      return rows.sort((a, b) => b.pct - a.pct);
    })(),
    big_week: DATES.filter((d) => new Date(d).getDay() === 5).at(-1),
    inst_totals: [
      { name: '自營商(自行買賣)', buy: 11.7e9, sell: 8.8e9, net: 2.9e9 }, { name: '自營商(避險)', buy: 20.1e9, sell: 18.4e9, net: 1.7e9 },
      { name: '投信', buy: 9.2e9, sell: 7.1e9, net: 2.1e9 }, { name: '外資及陸資(不含外資自營商)', buy: 180.4e9, sell: 171.2e9, net: 9.2e9 },
      { name: '外資自營商', buy: 0, sell: 0, net: 0 }, { name: '合計', buy: 221.4e9, sell: 205.5e9, net: 15.9e9 },
    ],
  };
}

const STRATS = [
  ['foreign_streak', '外資連買', '外資連續買超 3 日以上', ['連買天數', '5日買超(張)']], ['trust_streak', '投信連買', '投信連續買超 3 日以上', ['連買天數', '5日買超(張)']],
  ['inst_sync', '土洋同買', '外資與投信同日買超', ['外資(張)', '投信(張)']], ['big_holder_up', '大戶增持', '千張大戶持股比例週增 0.3 個百分點以上', ['週增(百分點)', '千張大戶%']],
  ['qfii_up', '外資持股增', '外資持股比例 5 日增加 0.3 個百分點以上', ['5日增(百分點)', '外資持股%']], ['ma_bull', '均線多頭', '收盤 > MA5 > MA10 > MA20 > MA60', ['MA20乖離%', '成交量(張)']],
  ['kd_golden', 'KD 黃金交叉', '日 K 值向上穿越 D 值，且 K < 50', ['K', 'D']], ['breakout', '創 20 日新高', '收盤創 20 日新高且成交量大於 5 日均量 1.5 倍', ['量比', '成交量(張)']],
  ['above_ma60', '站上季線', '今日收盤由下往上突破 60 日均線', ['季線', '成交量(張)']], ['chip_stable', '籌碼安定', '5 日融資減少、股價上漲', ['融資5日增減(張)', '5日漲幅%']],
  ['value', '低本益比高殖利率', '本益比 < 12 且殖利率 > 5%', ['本益比', '殖利率%']],
  ['sunset_d', '日級別日落', '收盤跌破前一日低點，且當日收黑', ['前一日低點', '跌破%']],
  ['sunset_w', '週級別日落', '本週收盤跌破前一週低點，且週 K 收黑', ['前一週低點', '跌破%']],
  ['sunset_m', '月級別日落', '本月收盤跌破前一個月低點，且月 K 收黑', ['前一月低點', '跌破%']],
  ['needle', '爆量金針探底', '前一日位於低檔（收盤在月線下且觸及 20 日新低），留長下影線（下影線 ≥ 實體 2 倍且占全日振幅一半以上），成交量 ≥ 5 日均量 2 倍；今日收盤上漲', ['量比', '今日漲跌%']],
  ['funding', '發債籌資題材', '近 30 日公告發行可轉債（CB）、海外籌資（ECB／GDR）或公司債（不含現金增資）', ['最近公告', '類型']],
  ['sunrise_d', '日級別日出', '收盤站上前一日高點，且當日收紅', ['前一日高點', '超越%']],
  ['sunrise_w', '週級別日出', '本週收盤站上前一週高點，且週 K 收紅', ['前一週高點', '超越%']],
  ['sunrise_m', '月級別日出', '本月收盤站上前一個月高點，且月 K 收紅', ['前一月高點', '超越%']],
  ['ma20_up', '月線上揚且站上', '20 日均線向上，且收盤在 20 日均線之上', ['MA20', '乖離%']],
  ['macd_zero', 'MACD 零軸上金叉', 'DIF 向上穿越 MACD 訊號線，且兩者皆在 0 軸之上', ['DIF', 'MACD']],
];

function screener() {
  const q = quotes().data;
  const codes = Object.keys(q).filter((c) => !c.startsWith('00'));
  const ev = events();
  return { date: DATES.at(-1), strategies: STRATS.map(([id, name, desc, cols], i) => {
    if (id === 'funding') {
      const rows = Object.entries(ev.stocks).flatMap(([c, list]) => list.filter((e) => ['cb', 'gdr', 'bond'].includes(e[1]) && e[2].startsWith('發行')).map((e) => [c, q[c][0], q[c][3], q[c][5], e[0], e[2].replace('發行', '')]));
      return { id, name, desc, cols: ['代號', '名稱', '收盤', '漲跌%', ...cols], rows };
    }
    const r = rng(hash(id));
    const pick = codes.filter((c) => r() < 0.3 + (i % 3) * 0.1 || (id.startsWith('sunrise') && c === '6488'));
    return { id, name, desc, cols: ['代號', '名稱', '收盤', '漲跌%', ...cols], rows: pick.map((c) => {
      const close = q[c][3], priceLike = /高點|低點|MA20|季線/.test(cols[0]);
      const v1 = id.includes('streak') ? 3 + Math.floor(r() * 6) : priceLike ? tick(close * (id.startsWith('sunset') ? 1.01 + r() * 0.03 : 0.96 + r() * 0.03)) : +(r() * (id === 'needle' ? 3 : 10) + (id === 'needle' ? 2 : 0)).toFixed(2);
      const v2 = priceLike ? +(((close / v1) - 1) * 100).toFixed(2) : cols[1].includes('%') ? +(r() * 4).toFixed(2) : Math.round(r() * 5000);
      return [c, q[c][0], close, q[c][5], v1, v2];
    }) };
  }) };
}

function events() {
  const now = new Date();
  const add = (d, h = 0, m = 0) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };
  const dt = (x) => `${iso(x)} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
  const third = (y, m) => { const d = new Date(y, m, 1); d.setDate(1 + ((3 - d.getDay() + 7) % 7) + 14); return iso(d); };
  // 示範情境：結算日設在 3 天後，讓結算週提醒出現
  const settle = [iso(add(3)), ...[1, 2].map((i) => third(now.getFullYear(), now.getMonth() + i))];
  const r = rng(7);
  const kinds = [['exdiv', '除息', '現金股利 3.5 元'], ['conf', '法說會', '14:00 台北'], ['agm', '股東常會', '改選董監']];
  const stocks = {};
  STOCKS.forEach(([code], i) => {
    if (code.startsWith('00') || i % 2) return;
    const [k, t, d] = kinds[i % 3];
    stocks[code] = [[iso(add(2 + Math.floor(r() * 40))), k, t, d]];
  });
  stocks['2330'] = [[iso(add(2)), 'exdiv', '除息', '現金股利 5 元'], [iso(add(23)), 'conf', '法說會', '14:00 台北']];
  stocks['2454'] = [[iso(add(5)), 'conf', '法說會', '15:00 線上']];
  stocks['2317'] = [[iso(add(-2)), 'conf', '法說會', '14:00 台北'], [iso(add(20)), 'agm', '股東臨時會', '']];
  stocks['6488'] = [[iso(add(9)), 'exdiv', '除息', '現金股利 4 元'], [iso(add(-6)), 'gdr', '發行海外籌資', '本公司董事會決議發行海外存託憑證']];
  // 示範：籌資類重大訊息（近 30 天）
  stocks['2330'].unshift([iso(add(-4)), 'bond', '發行公司債', '公告本公司發行無擔保普通公司債發行條件']);
  stocks['2454'].unshift([iso(add(-12)), 'cap', '現金增資', '本公司董事會決議辦理現金增資發行新股']);
  (stocks['3105'] ||= []).unshift([iso(add(-2)), 'cb', '發行可轉債', '公司董事會決議發行國內第三次無擔保轉換公司債']);
  (stocks['8299'] ||= []).unshift([iso(add(-9)), 'cb', '可轉債公告', '公告國內第二次無擔保轉換公司債轉換普通股之增資基準日']);
  return {
    generated: dt(now),
    us: [
      { date: dt(add(1, 21, 30)), title: '核心 PCE 物價指數（m/m）', detail: '預測 0.2%／前值 0.3%' },
      { date: dt(add(1, 21, 30)), title: 'GDP 終值（q/q）', detail: '預測 4.3%／前值 4.3%' },
      { date: dt(add(3, 21, 30)), title: '非農就業人數', detail: '預測 165K／前值 150K' },
    ],
    fomc: [{ date: iso(add(38)), title: 'FOMC 利率決議', detail: '' }],
    settlement: settle, holidays: [],
    general: [[iso(new Date(now.getFullYear(), now.getMonth() + 1, 10)), 'rev', `${now.getMonth() + 1} 月營收公布期限`, '上市櫃公司須於每月 10 日前公告上月營收']],
    stocks,
  };
}

export function demo(path, mkt) {
  if ((mkt || MKT) === 'us') return demoUS(path);
  let m;
  if (path === 'meta.json') return { updated: new Date().toISOString().slice(0, 16), latest: DATES.at(-1), stocks: STOCKS.length, demo: true };
  if (path === 'quotes.json') return quotes();
  if (path === 'market.json') return market();
  if (path === 'screener.json') return screener();
  if (path === 'events.json') return events();
  if ((m = path.match(/^index\/(\w+)\.json$/))) return index(m[1]);
  if ((m = path.match(/^stock\/(\w+)\.json$/))) { const s = stock(m[1]); if (!s) throw new Error('示範資料只包含部分股票'); return s; }
  throw new Error('找不到 ' + path);
}
