// 美股示範資料：預覽或還沒設定美股時使用。所有數字皆為隨機產生，不代表真實行情。
const US = [
  ['AAPL', 'Apple Inc.', '普通股', 230, 55e6], ['MSFT', 'Microsoft Corp', '普通股', 430, 22e6], ['NVDA', 'NVIDIA Corp', '普通股', 140, 240e6],
  ['AMZN', 'Amazon.com Inc', '普通股', 210, 40e6], ['GOOGL', 'Alphabet Inc. Class A', '普通股', 180, 28e6], ['META', 'Meta Platforms Inc', '普通股', 580, 14e6],
  ['TSLA', 'Tesla Inc', '普通股', 330, 95e6], ['AVGO', 'Broadcom Inc', '普通股', 220, 25e6], ['AMD', 'Advanced Micro Devices', '普通股', 140, 45e6],
  ['TSM', 'Taiwan Semiconductor ADR', 'ADR', 200, 15e6], ['NFLX', 'Netflix Inc', '普通股', 900, 4e6], ['JPM', 'JPMorgan Chase & Co', '普通股', 240, 9e6],
  ['V', 'Visa Inc', '普通股', 310, 7e6], ['KO', 'Coca-Cola Co', '普通股', 63, 14e6], ['INTC', 'Intel Corp', '普通股', 22, 70e6],
  ['PLTR', 'Palantir Technologies', '普通股', 70, 80e6], ['SPY', 'SPDR S&P 500 ETF Trust', 'ETF', 590, 60e6], ['QQQ', 'Invesco QQQ Trust', 'ETF', 510, 35e6],
  ['DIA', 'SPDR Dow Jones Industrial Average ETF', 'ETF', 430, 3e6], ['IWM', 'iShares Russell 2000 ETF', 'ETF', 225, 30e6],
  ['VOO', 'Vanguard S&P 500 ETF', 'ETF', 540, 5e6], ['SOXX', 'iShares Semiconductor ETF', 'ETF', 220, 4e6],
  ['BAC', 'Bank of America Corp', '普通股', 45, 35e6], ['WFC', 'Wells Fargo & Co', '普通股', 72, 16e6], ['PEP', 'PepsiCo Inc', '普通股', 150, 6e6],
  ['MDLZ', 'Mondelez International', '普通股', 62, 8e6], ['WMT', 'Walmart Inc', '普通股', 92, 17e6], ['COST', 'Costco Wholesale', '普通股', 940, 2e6],
];
// 示範族群（真實資料依 SEC 產業代碼歸類）
const SECTOR = { AAPL: '電腦與周邊', MSFT: '軟體與網路', NVDA: '半導體', AMZN: '零售', GOOGL: '軟體與網路', META: '軟體與網路', TSLA: '汽車與零組件',
  AVGO: '半導體', AMD: '半導體', TSM: '半導體', NFLX: '娛樂與休閒', JPM: '銀行', V: '金融服務', KO: '食品飲料', INTC: '半導體', PLTR: '軟體與網路',
  BAC: '銀行', WFC: '銀行', PEP: '食品飲料', MDLZ: '食品飲料', WMT: '零售', COST: '零售' };
// 示範配息（每股美元，季配）與分割
const DIVPS = { AAPL: 0.26, MSFT: 0.83, KO: 0.51, SPY: 1.74, JPM: 1.4, PEP: 1.42, VOO: 1.6 };
const SPLITS = { NVDA: [[100, 1, 10]], WMT: [[160, 1, 3]] };
const IDX = [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq 100'], ['DIA', '道瓊工業'], ['SOXX', '費城半導體']];

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 11);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const r2 = (x) => Math.round(x * 100) / 100;
const DATES = (() => {
  const out = [], d = new Date();
  d.setDate(d.getDate() - 1);
  while (out.length < 400) { if (d.getDay() % 6) out.push(iso(d)); d.setDate(d.getDate() - 1); }
  return out.reverse();
})();
const cache = {};

function stock(code) {
  if (cache[code]) return cache[code];
  const s = US.find((x) => x[0] === code);
  if (!s) return null;
  const r = rng(hash(code));
  let p = s[3] * (0.6 + r() * 0.3), drift = 0, prevC = null;
  const rows = DATES.map((date, i) => {
    if (i % 30 === 0) drift = (r() - 0.42) * 0.006;
    const o = p * (1 + (r() - 0.5) * 0.01);
    p = Math.max(1, p * (1 + drift + (r() - 0.5) * 0.035));
    const c = r2(p), h = r2(Math.max(o, c) * (1 + r() * 0.012)), l = r2(Math.min(o, c) * (1 - r() * 0.012));
    const v = Math.round((s[4] * (0.6 + r() * 0.9)) / 1000);
    const row = [date, r2(o), h, l, c, prevC == null ? null : r2(c - prevC), v, Math.round(v * 1000 * c)];
    prevC = c;
    return row;
  });
  const g = s[2] === 'ETF' ? 'ETF' : SECTOR[code];
  const div = DIVPS[code] ? DATES.filter((_, i) => i % 63 === 20).map((d) => [d, DIVPS[code], 0]) : [];
  const splits = (SPLITS[code] || []).map(([back, f, t]) => [DATES[DATES.length - 1 - back], f, t]);
  return (cache[code] = { info: { code, name: s[1], market: 'us', industry: g || s[2], type: s[2], tags: g ? [g] : [], exch: 'XNAS' },
    cols: ['d', 'o', 'h', 'l', 'c', 'chg', 'v', 'amt'], rows, div, splits, ev: [] });
}

function quotes() {
  const data = {};
  for (const [code] of US) {
    const st = stock(code), a = st.rows.at(-1), prev = a[4] - (a[5] || 0);
    data[code] = [st.info.name, 'us', st.info.industry, a[4], a[5], prev ? r2(((a[5] || 0) / prev) * 100) : 0, a[6], a[7], st.info.tags];
  }
  return { date: DATES.at(-1), cols: ['name', 'market', 'industry', 'close', 'chg', 'pct', 'vol', 'amt', 'tags'], data };
}

// 族群當日表現（與後端 group_today 相同算法：成交值加權漲跌幅，至少 3 檔）
function sectorsOf(q) {
  const sec = {};
  for (const v of Object.values(q)) for (const g of v[8] || []) {
    const x = (sec[g] ??= { name: g, n: 0, up: 0, down: 0, amt: 0, w: 0 });
    x.n++; x.up += v[4] > 0; x.down += v[4] < 0; x.amt += v[7]; x.w += v[7] * v[5];
  }
  return Object.values(sec).filter((x) => x.n >= 3).map((x) => ({ name: x.name, n: x.n, up: x.up, down: x.down, amt: r2(x.amt / 1e8), pct: r2(x.w / x.amt), main: true }))
    .sort((a, b) => b.pct - a.pct);
}

function market() {
  const q = quotes().data, arr = Object.entries(q);
  const lst = (a, val) => a.slice(0, 30).map(([k, v]) => [k, v[0], v[3], v[5], val(v)]);
  const indices = {};
  for (const [code, name] of IDX) {
    const R = stock(code).rows, a = R.at(-1), p = R.at(-2)[4];
    indices[code] = { name, date: a[0], open: a[1], high: a[2], low: a[3], close: a[4], change: r2(a[4] - p), change_pct: r2(((a[4] - p) / p) * 100) };
  }
  const up = arr.filter(([, v]) => v[4] > 0).length, down = arr.filter(([, v]) => v[4] < 0).length;
  return {
    us: true, date: DATES.at(-1), indices,
    // 示範：家數放大成接近真實市場的規模
    breadth: [{ market: 'us', up: up * 210, down: down * 210, flat: 480 }],
    ranks: {
      gainers: lst([...arr].sort((a, b) => b[1][5] - a[1][5]), (v) => v[6]), losers: lst([...arr].sort((a, b) => a[1][5] - b[1][5]), (v) => v[6]),
      volume: lst([...arr].sort((a, b) => b[1][6] - a[1][6]), (v) => v[6]), amount: lst([...arr].sort((a, b) => b[1][7] - a[1][7]), (v) => r2(v[7] / 1e8)),
    },
    market: { amount: 6.8e11 }, sectors: [], inst_totals: [], inst_date: null, limits: null, sector_perf: null, tag_sectors: sectorsOf(q),
  };
}

const STRATS = [
  ['ma_bull', '均線多頭', '收盤 > MA5 > MA10 > MA20 > MA60', ['MA20乖離%', '成交量(千股)']],
  ['kd_golden', 'KD 黃金交叉', '日 K 值向上穿越 D 值，且 K < 50', ['K', 'D']],
  ['breakout', '創 20 日新高', '收盤創 20 日新高且成交量大於 5 日均量 1.5 倍', ['量比', '成交量(千股)']],
  ['above_ma60', '站上季線', '今日收盤由下往上突破 60 日均線', ['季線', '成交量(千股)']],
  ['sunrise_d', '日級別日出', '收盤站上前一日高點，且當日收紅', ['前一日高點', '超越%']],
  ['sunrise_w', '週級別日出', '本週收盤站上前一週高點，且週 K 收紅', ['前一週高點', '超越%']],
  ['sunrise_m', '月級別日出', '本月收盤站上前一個月高點，且月 K 收紅', ['前一月高點', '超越%']],
  ['sunset_d', '日級別日落', '收盤跌破前一日低點，且當日收黑', ['前一日低點', '跌破%']],
  ['sunset_w', '週級別日落', '本週收盤跌破前一週低點，且週 K 收黑', ['前一週低點', '跌破%']],
  ['sunset_m', '月級別日落', '本月收盤跌破前一個月低點，且月 K 收黑', ['前一月低點', '跌破%']],
  ['needle', '爆量金針探底', '前一日低檔長下影爆量，今日上漲', ['量比', '今日漲跌%']],
  ['ma20_up', '月線上揚且站上', '20 日均線向上，且收盤在 20 日均線之上', ['MA20', '乖離%']],
  ['macd_zero', 'MACD 零軸上金叉', 'DIF 向上穿越 MACD 訊號線，且兩者皆在 0 軸之上', ['DIF', 'MACD']],
];

function screener() {
  const q = quotes().data, codes = Object.keys(q);
  return { date: DATES.at(-1), strategies: [...STRATS.map(([id, name, desc, cols], i) => {
    const r = rng(hash(id));
    const pick = codes.filter(() => r() < 0.25 + (i % 3) * 0.1);
    return { id, name, desc, cols: ['代號', '名稱', '收盤', '漲跌%', ...cols], rows: pick.map((c) => {
      const close = q[c][3], priceLike = /高點|低點|MA20|季線/.test(cols[0]);
      const v1 = priceLike ? r2(close * (id.startsWith('sunset') ? 1.02 : 0.97)) : r2(r() * 10);
      const v2 = priceLike ? r2((close / v1 - 1) * 100) : cols[1].includes('%') ? r2(r() * 4) : Math.round(r() * 50000);
      return [c, q[c][0], close, q[c][5], v1, v2];
    }) };
  }), ...screenerX(q)] };
}


// ---------------- 示範：籌碼、基本面、重大訊息 ----------------
const addD = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const PEOPLE = ['Jane Morgan', 'David Chen', 'Robert Lee', 'Maria Garcia', 'James Wilson', 'Emily Park', 'Vanguard Group', 'Thomas Brown'];
const TITLES = ['CEO', 'CFO', 'Director', 'COO', 'General Counsel', 'Director', '10% 大股東', 'CTO'];
const GM = { 半導體: 55, 軟體與網路: 72, 電腦與周邊: 45, 零售: 25, 銀行: 0, 食品飲料: 55, 汽車與零組件: 18, 金融服務: 80, 娛樂與休閒: 42 };
const exCache = {};
function extra(code) {
  if (exCache[code]) return exCache[code];
  const st = stock(code);
  if (!st) return null;
  const r = rng(hash(code + 'x'));
  const last = DATES.at(-1), close = st.rows.at(-1)[4];
  const etf = st.info.type === 'ETF';
  const so = Math.round((5e10 + r() * 2e12) / close);
  const si = [], sv = [];
  let base = so * (0.01 + r() * 0.04);
  for (let i = 25; i >= 0; i--) { base *= 0.92 + r() * 0.17; si.push([addD(last, -i * 15 - 10), Math.round(base), r2(1 + r() * 4)]); }
  for (const d of DATES.slice(-60)) sv.push([d, r2(32 + r() * 22)]);
  const out = { si, sv, ins: [], f144: [], inst: [], fund: null, fil: [], lockup: null };
  if (!etf) {
    // 內部人交易
    for (let i = 0; i < 28; i++) {
      const d = DATES[Math.floor(r() * (DATES.length - 1))], k = Math.floor(r() * PEOPLE.length), row = st.rows.find((x) => x[0] === d);
      const code2 = ['S', 'S', 'S', 'A', 'F', 'M', 'P', 'S'][Math.floor(r() * 8)];
      const sh = Math.round((code2 === 'P' ? 2000 : 8000) * (1 + r() * 20));
      out.ins.push([d, PEOPLE[k], TITLES[k], code2, sh, code2 === 'A' ? 0 : r2(row?.[4] || close), code2 === 'A' || code2 === 'M' || code2 === 'P' ? 'A' : 'D', Math.round(sh * (5 + r() * 40)), addD(d, 2)]);
    }
    out.ins.sort((a, b) => (a[0] < b[0] ? 1 : -1));
    // 13F 機構持股（4 季）
    let holders = Math.round(1500 + r() * 2500), held = so * (0.6 + r() * 0.15);
    const qEnds = [];
    for (let y = +last.slice(0, 4); qEnds.length < 13; y--) for (const md of ['12-31', '09-30', '06-30', '03-31']) { const e = `${y}-${md}`; if (e <= addD(last, -40)) qEnds.push(e); }
    for (const e of qEnds.slice(0, 4).reverse()) { holders += Math.round((r() - 0.4) * 120); held *= 0.97 + r() * 0.07; out.inst.push([e, holders, Math.round(held), Math.round(held * close * (0.9 + r() * 0.2))]); }
    // 財報（12 季）
    const gm = GM[SECTOR[code]] ?? 40, nm = gm ? gm * 0.4 : 25;
    const pe = 18 + r() * 25, epsNow = close / pe / 4;
    let rev = (epsNow * so) / (nm / 100) / Math.pow(1.04, 11);
    const q = [];
    qEnds.slice(0, 12).reverse().forEach((e, i) => {
      rev *= 1 + (r() - 0.3) * 0.12; const ni = rev * (nm / 100) * (0.8 + r() * 0.4);
      const assets = rev * 6, liab = assets * (code === 'JPM' || code === 'BAC' || code === 'WFC' ? 0.9 : 0.45 + r() * 0.2);
      q.push([e, Math.round(rev), gm ? Math.round(rev * gm / 100) : null, Math.round(rev * nm / 100 * 1.25), Math.round(ni), r2(ni / so), Math.round(ni * 1.3), Math.round(rev * 0.06),
        Math.round(assets), Math.round(liab), Math.round(assets - liab), Math.round(assets * 0.12)]);
    });
    const a = [];
    for (let y = 0; y < 3; y++) { const g = q.slice(y * 4, y * 4 + 4); if (g.length === 4 && g[3][0].endsWith('12-31')) a.push([g[3][0], ...[1, 2, 3, 4].map((k) => g.reduce((t, x) => t + (x[k] || 0), 0)), r2(g.reduce((t, x) => t + x[5], 0)), ...[6, 7].map((k) => g.reduce((t, x) => t + x[k], 0)), g[3][8], g[3][9], g[3][10], g[3][11]]); }
    out.fund = { cur: 'USD', cols: ['end', 'rev', 'gp', 'op', 'ni', 'eps', 'ocf', 'capex', 'assets', 'liab', 'equity', 'cash'], q, a, so, so_date: addD(last, -30) };
    // 申報
    const fil = [];
    q.slice(-5).forEach((x) => {
      const d = addD(x[0], 28 + Math.floor(r() * 10));
      if (d <= last) { fil.push([d, '8-K', '財報發布（8-K）', 'fin', 'https://www.sec.gov/', '']); fil.push([addD(d, 1), x[0].endsWith('12-31') ? '10-K' : '10-Q', x[0].endsWith('12-31') ? '年報（10-K）' : '季報（10-Q）', 'fin', 'https://www.sec.gov/', '']); }
    });
    const misc = [['8-K', '主管異動（8-K）', 'k8'], ['8-K', '重大合約（8-K）', 'k8'], ['SC 13G/A', '大股東持股變動（13G/A）', 'holder'], ['8-K', '庫藏股（8-K）', 'k8']];
    for (const [f, l, k] of misc) if (r() < 0.7) fil.push([DATES[Math.floor(r() * DATES.length)], f, l, k, 'https://www.sec.gov/', '']);
    for (let i = 0; i < 3; i++) {
      const d = DATES[DATES.length - 1 - Math.floor(r() * 80)], k = Math.floor(r() * 6), sh = Math.round(20000 + r() * 200000);
      out.f144.push([d, PEOPLE[k], sh, Math.round(sh * close), addD(d, 3)]);
      fil.push([d, '144', '內部人預計賣股（144）', 'f144', 'https://www.sec.gov/', `${PEOPLE[k]}・${sh.toLocaleString('en-US')} 股・約 $${(sh * close / 1e6).toFixed(2)}M・預計 ${addD(d, 3)} 起賣`]);
    }
    if (code === 'PLTR' || code === 'INTC') fil.push([DATES[DATES.length - 1 - 8], code === 'PLTR' ? 'S-3ASR' : '424B5', code === 'PLTR' ? '增資發行登記（S-3ASR）' : '增資發行說明書（424B5）', 'offer', 'https://www.sec.gov/', '']);
    out.fil = fil.sort((x, y) => (x[0] < y[0] ? 1 : -1));
    if (code === 'PLTR') out.lockup = addD(last, 20);
  }
  return (exCache[code] = out);
}
// K 線上的事件與 events.json（和後端 prepare 相同規則）
function evOf(code) {
  const x = extra(code);
  if (!x) return [];
  const ev = x.fil.filter((f) => !['6-K', 'S-8', '424B3'].includes(f[1]) && !f[1].endsWith('/A')).map((f) => [f[0], f[3], f[2], f[5]]);
  const day = {};
  for (const i of x.ins) if (i[3] === 'P' || i[3] === 'S') { const k = i[0] + i[3]; (day[k] ??= [i[0], i[3], 0, new Set()]); day[k][2] += i[4] * i[5]; day[k][3].add(i[1]); }
  for (const [d, t, v, who] of Object.values(day)) if (t === 'P' || v >= 1e6) ev.push([d, t === 'P' ? 'insb' : 'inss', `內部人${t === 'P' ? '買進' : '賣出'} $${(v / 1e6).toFixed(2)}M`, `${who.size} 人`]);
  if (x.lockup) ev.push([x.lockup, 'lockup', '預估閉鎖期解禁', '上市日 + 180 天（示範）']);
  for (const [d, f, t] of stock(code).splits || []) ev.push([d, 'split', t > f ? `股票分割 ${f}→${t}` : `股票合併 ${f}→${t}`, '']);
  return ev.sort((a, b) => (a[0] > b[0] ? 1 : -1));
}
function eventsUS() {
  const lo = addD(DATES.at(-1), -30), stocks = {};
  for (const [c] of US) { const e = evOf(c).filter((x) => x[0] >= lo); if (e.length) stocks[c] = e; }
  return { generated: '', general: [], stocks };
}
const STRATS_X = [
  ['insider_buy', '內部人買進', '近 30 天有董事、主管或大股東在公開市場買進（Form 4）', ['買進人數', '買進金額(USD)']],
  ['insider_sell', '內部人大額賣出', '近 30 天內部人在公開市場賣出合計 500 萬美元以上', ['賣出人數', '賣出金額(USD)']],
  ['short_high', '放空比例高', '放空股數佔流通股 15% 以上，或回補天數 7 天以上', ['放空佔比%', '回補天數']],
  ['inst_up', '機構持股增', '最新一季 13F 機構持股股數季增 10% 以上（至少 20 家機構）', ['季增%', '機構家數']],
  ['offering', '近期增資發行', '近 30 天有發行新股相關申報（S-1／S-3／F-1／F-3／424B）', ['申報日', '申報類型']],
  ['lockup_soon', '即將解禁', '上市滿 180 天的預估閉鎖期解禁日在 30 天內', ['預估解禁日', '剩餘天數']],
  ['rev_growth', '營收年增 20%', '最新一季營收比去年同季成長 20% 以上', ['年增%', '季末']],
  ['eps_turn', 'EPS 轉正', '最新一季 EPS 由負（或零）轉正', ['上季 EPS', '本季 EPS']],
];
function screenerX(q) {
  const lo = addD(DATES.at(-1), -30), rows = Object.fromEntries(STRATS_X.map(([k]) => [k, []]));
  for (const [c] of US) {
    const x = extra(c), v = q[c], head = [c, v[0], v[3], v[5]];
    const buys = x.ins.filter((i) => i[3] === 'P' && i[0] >= lo), sells = x.ins.filter((i) => i[3] === 'S' && i[0] >= lo);
    if (buys.length) rows.insider_buy.push(head.concat([new Set(buys.map((i) => i[1])).size, Math.round(buys.reduce((t, i) => t + i[4] * i[5], 0))]));
    const sv = sells.reduce((t, i) => t + i[4] * i[5], 0);
    if (sv >= 5e6) rows.insider_sell.push(head.concat([new Set(sells.map((i) => i[1])).size, Math.round(sv)]));
    const so = x.fund?.so, s1 = x.si.at(-1);
    if (so && s1 && (s1[1] / so * 100 >= 3 || s1[2] >= 4)) rows.short_high.push(head.concat([r2(s1[1] / so * 100), s1[2]]));
    const off = x.fil.find((f) => f[3] === 'offer' && f[0] >= lo);
    if (off) rows.offering.push(head.concat([off[0], off[1]]));
    if (x.lockup) rows.lockup_soon.push(head.concat([x.lockup, 20]));
    const Q = x.fund?.q || [];
    if (Q.length >= 5 && (Q.at(-1)[1] / Q.at(-5)[1] - 1) * 100 >= 10) rows.rev_growth.push(head.concat([r2((Q.at(-1)[1] / Q.at(-5)[1] - 1) * 100), Q.at(-1)[0]]));
  }
  return STRATS_X.map(([id, name, desc, cols]) => ({ id, name, desc, cols: ['代號', '名稱', '收盤', '漲跌%', ...cols], rows: rows[id] }));
}

function index(code) {
  const st = stock(code);
  if (!st) throw new Error('找不到 ' + code);
  return { name: (IDX.find((x) => x[0] === code) || [])[1] || code, cols: ['d', 'o', 'h', 'l', 'c', 'amt', 'mbal', 'fi', 'it'],
    rows: st.rows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[7], null, null, null]) };
}

export function demoUS(path) {
  let m;
  if (path === 'meta.json') return { updated: new Date().toISOString().slice(0, 16), latest: DATES.at(-1), stocks: US.length, demo: true, market: 'us' };
  if (path === 'quotes.json') return quotes();
  if (path === 'market.json') return market();
  if (path === 'screener.json') return screener();
  if (path === 'events.json') return eventsUS();
  if ((m = path.match(/^extra\/([\w.]+)\.json$/))) { const x = extra(m[1]); if (!x) throw new Error('美股示範資料只包含部分股票'); return x; }
  if ((m = path.match(/^index\/([\w.]+)\.json$/))) return index(m[1]);
  if ((m = path.match(/^stock\/([\w.]+)\.json$/))) { const s = stock(m[1]); if (!s) throw new Error('美股示範資料只包含部分股票'); return { ...s, ev: evOf(m[1]) }; }
  throw new Error('找不到 ' + path);
}
