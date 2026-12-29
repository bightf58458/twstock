// 資產記帳的計算核心（不碰畫面，方便測試）。
//
// 紀錄格式（存在 store 的 'pfTx'，以 id 為鍵；跨裝置同步時逐筆合併，見 storage.js COLLECTIONS）：
//   共通：{ id, u: 最後修改時間(ms), c: 建立時間(ms), del?: 1 表示已刪除, type, date: 'YYYY-MM-DD', note? }
//   buy／sell：code, name, qty(股), price, fee, tax, dt?(當沖)
//   div：code, name, cash(現金股利，元), sh(配股股數), fee(匯費、二代健保等)
//        自動登記的另有 auto: 1、ex: 除權息日；使用者修改過會加 ed: 1（之後不再自動改動）
//   cash：amount(入金為正、出金為負)
//
// 成本採「平均成本法」：買進成本含手續費；賣出時以當下平均成本計算已實現損益；配股以 0 成本加入股數。

// 股數去掉浮點誤差（美股可到小數第 5 位，保留 6 位計算）
const q6 = (x) => Math.round(x * 1e6) / 1e6;

// 台股券商手續費不足 20 元以 20 元計（整股、零股皆同），可在設定中自行調整
export const DEFAULT_CFG = { disc: 1, minFee: 20, minFeeOdd: 20, netUnreal: true, autoDiv: true, divFee: 10 };
export const FEE_RATE = 0.001425;
// 美股（紀錄存在 'pfTx@us'）：手續費依比例＋最低收費（多數美國券商為 0），沒有證交稅；股利預扣 30% 稅
export const DEFAULT_CFG_US = { us: true, feeRate: 0, minFee: 0, netUnreal: true, autoDiv: true, divTax: 30 };

// 金額四捨五入：台股到元，美股到分（setMoneyMode 由資產頁依市場設定）
let SCALE = 1;
export function setMoneyMode(us) { SCALE = us ? 100 : 1; }
export const rnd = (x) => Math.round(x * SCALE) / SCALE;

export const isETF = (code) => /^00/.test(code || '');
export function taxRate(code, dayTrade) {
  if (isETF(code)) return 0.001;
  return dayTrade ? 0.0015 : 0.003;
}

// 依設定估算手續費與證交稅（使用者仍可手動修改）
export function calcFees(cfg, { side, code, price, qty, dayTrade = false }) {
  const c = { ...(cfg?.us ? DEFAULT_CFG_US : DEFAULT_CFG), ...(cfg || {}) };
  const amt = (price || 0) * (qty || 0);
  if (!amt) return { fee: 0, tax: 0, amt: 0 };
  if (c.us) return { fee: amt ? rnd(Math.max(c.minFee || 0, (amt * (c.feeRate || 0)) / 100)) : 0, tax: 0, amt: rnd(amt) };
  const odd = qty % 1000 !== 0 && qty < 1000;
  const min = odd ? c.minFeeOdd : c.minFee;
  const fee = Math.max(min, Math.floor(amt * FEE_RATE * (c.disc || 1)));
  const tax = side === 'sell' ? Math.floor(amt * taxRate(code, dayTrade)) : 0;
  return { fee, tax, amt: Math.round(amt) };
}

// 交割金額：買進為支出（負），賣出為收入（正）
export function settle(t) {
  const amt = rnd(t.price * t.qty);
  return t.type === 'buy' ? -(amt + (t.fee || 0)) : amt - (t.fee || 0) - (t.tax || 0);
}

const ORDER = { cash: 0, split: 0.5, buy: 1, div: 2, sell: 3 }; // 分割在當天買賣之前生效
export function activeList(coll) {
  return Object.values(coll || {})
    .filter((t) => t && !t.del && t.type && t.date)
    .sort((a, b) => (a.date === b.date ? (ORDER[a.type] - ORDER[b.type]) || ((a.c || 0) - (b.c || 0)) : a.date < b.date ? -1 : 1));
}

// 逐筆計算庫存、已實現損益、股利、現金
export function compute(list, { upTo } = {}) {
  const pos = {};
  const realized = [], divs = [], warn = [], closed = [], splits = [];
  let cash = 0, deposit = 0, fees = 0, taxes = 0, hasCash = false;
  // 每檔：目前這一輪（上次出清後到現在）的股數與成本；all* 為所有輪次合計（歷史）
  const newCycle = (d) => ({ start: d, buyQty: 0, stockQty: 0, cost: 0, sellQty: 0, sellAmt: 0, proceeds: 0, realized: 0, div: 0, fees: 0, taxes: 0, n: 0, soldCost: 0, sellFees: 0, lastSell: null, ids: [] });
  const P = (t) => (pos[t.code] ??= { code: t.code, name: t.name || t.code, qty: 0, cost: 0, realized: 0, div: 0, first: t.date, allBuy: 0, allSell: 0, cyc: newCycle(t.date) });
  for (const t of list) {
    if (upTo && t.date > upTo) break;
    if (t.type === 'cash') { cash += t.amount || 0; deposit += t.amount || 0; hasCash = true; continue; }
    if (t.type === 'split') { // 股票分割／合併：股數依比例調整，總成本不變；沒有持股就不影響
      const p = pos[t.code];
      if (!p || p.qty <= 0 || !t.sfrom || !t.sto) continue;
      const nq = +(p.qty * t.sto / t.sfrom).toFixed(6), d = nq - p.qty;
      p.qty = nq; p.cyc.stockQty += d; p.cyc.ids.push(t.id);
      splits.push({ id: t.id, date: t.date, code: t.code, name: p.name, sfrom: t.sfrom, sto: t.sto, before: nq - d, after: nq });
      continue;
    }
    const p = P(t);
    if (t.name) p.name = t.name;
    if (t.type === 'buy') {
      if (p.qty === 0) { p.first = t.date; if (!p.cyc.n || p.cyc.closed) p.cyc = newCycle(t.date); }
      const c = rnd(t.price * t.qty) + (t.fee || 0);
      p.qty = q6(p.qty + t.qty);
      p.cost += c; p.allBuy += c;
      Object.assign(p.cyc, { buyQty: p.cyc.buyQty + t.qty, cost: p.cyc.cost + c, fees: p.cyc.fees + (t.fee || 0), n: p.cyc.n + 1 }); p.cyc.ids.push(t.id);
      cash += settle(t); fees += t.fee || 0;
    } else if (t.type === 'sell') {
      let q = t.qty;
      if (q > p.qty) { warn.push({ id: t.id, msg: `${t.date} 賣出 ${p.name} ${t.qty} 股，超過當時持股 ${p.qty} 股` }); q = p.qty; }
      const avg = p.qty ? p.cost / p.qty : 0;
      const costOut = rnd(avg * q);
      const ratio = t.qty ? q / t.qty : 0;
      const proceeds = rnd((rnd(t.price * t.qty) - (t.fee || 0) - (t.tax || 0)) * ratio);
      const pnl = proceeds - costOut;
      p.qty = q6(p.qty - q); p.cost -= costOut;
      if (p.qty === 0) p.cost = 0;
      p.realized += pnl; p.allSell += proceeds;
      Object.assign(p.cyc, { sellQty: q6(p.cyc.sellQty + q), sellAmt: p.cyc.sellAmt + rnd(t.price * q), proceeds: p.cyc.proceeds + proceeds, realized: p.cyc.realized + pnl,
        soldCost: p.cyc.soldCost + costOut, sellFees: p.cyc.sellFees + (t.fee || 0) + (t.tax || 0), lastSell: t.date,
        fees: p.cyc.fees + (t.fee || 0), taxes: p.cyc.taxes + (t.tax || 0), n: p.cyc.n + 1 }); p.cyc.ids.push(t.id);
      // 出清（股數歸零）：這一輪結束，記錄起來
      if (p.qty === 0 && !p.cyc.closed) {
        const y = p.cyc, got = y.buyQty + y.stockQty, total = y.realized + y.div;
        y.closed = true;
        closed.push({ code: p.code, name: p.name, start: y.start, end: t.date, days: Math.round((Date.parse(t.date) - Date.parse(y.start)) / 864e5),
          buyQty: y.buyQty, stockQty: y.stockQty, cost: y.cost, avgCost: got ? y.cost / got : 0, sellQty: y.sellQty, sellAvg: y.sellQty ? y.sellAmt / y.sellQty : 0,
          proceeds: y.proceeds, realized: y.realized, div: y.div, total, pct: y.cost ? (total / y.cost) * 100 : 0, fees: y.fees, taxes: y.taxes, n: y.n, ids: [...y.ids] });
      }
      realized.push({ id: t.id, date: t.date, code: t.code, name: p.name, qty: q, price: t.price, avg, cost: costOut, proceeds, pnl, pct: costOut ? (pnl / costOut) * 100 : 0, fee: t.fee || 0, tax: t.tax || 0 });
      cash += settle(t); fees += t.fee || 0; taxes += t.tax || 0;
    } else if (t.type === 'div') {
      const net = (t.cash || 0) - (t.fee || 0);
      p.qty = q6(p.qty + (t.sh || 0));
      p.div += net;
      const last = p.qty === (t.sh || 0) && p.cyc.closed ? closed.findLast((x) => x.code === p.code) : null;
      if (last) { // 出清後才入帳的股利（例如發放日在賣出之後）算在上一輪
        last.div += net; last.total += net; last.pct = last.cost ? (last.total / last.cost) * 100 : 0; last.ids.push(t.id);
        if (t.sh) { p.cyc = newCycle(t.date); p.cyc.stockQty = t.sh; p.cyc.n = 1; p.cyc.ids.push(t.id); }
      } else { p.cyc.div += net; p.cyc.stockQty += t.sh || 0; p.cyc.ids.push(t.id); }
      cash += net;
      divs.push({ id: t.id, date: t.date, code: t.code, name: p.name, cash: t.cash || 0, sh: t.sh || 0, fee: t.fee || 0, net });
    }
  }
  // 持有中但已經賣出一部分：已賣出的部分也算已實現（成本＝賣出時的平均成本）
  const partial = [];
  for (const p of Object.values(pos)) {
    const y = p.cyc;
    if (p.qty <= 0 || y.closed || !y.sellQty) continue;
    partial.push({ open: true, code: p.code, name: p.name, start: y.start, end: y.lastSell, days: Math.round((Date.parse(y.lastSell) - Date.parse(y.start)) / 864e5),
      buyQty: y.sellQty, stockQty: 0, cost: y.soldCost, avgCost: y.sellQty ? y.soldCost / y.sellQty : 0, sellQty: y.sellQty, sellAvg: y.sellQty ? y.sellAmt / y.sellQty : 0,
      proceeds: y.proceeds, realized: y.realized, div: 0, total: y.realized, pct: y.soldCost ? (y.realized / y.soldCost) * 100 : 0, fees: y.sellFees, taxes: y.taxes,
      n: y.n, holdQty: p.qty, ids: [...y.ids] });
  }
  return { pos, realized, divs, closed, partial, splits, cash, deposit, fees, taxes, hasCash, warn };
}

// 目前庫存（含現價、未實現損益）。price(code) 回傳 { close, chg } 或 null
export function holdings(res, price, cfg) {
  const c = { ...DEFAULT_CFG, ...(cfg || {}) };
  const rows = [];
  for (const p of Object.values(res.pos)) {
    if (p.qty <= 0) continue;
    const q = price(p.code) || {};
    const close = q.close ?? (p.cost / p.qty);
    const mv = rnd(close * p.qty);
    const est = c.netUnreal ? calcFees(c, { side: 'sell', code: p.code, price: close, qty: p.qty }) : { fee: 0, tax: 0 };
    const net = mv - est.fee - est.tax;
    const avg = p.cost / p.qty;
    // 損益兩平價：賣出後扣掉手續費與證交稅剛好回本
    const r = c.netUnreal ? FEE_RATE * (c.disc || 1) + taxRate(p.code) : 0;
    rows.push({
      code: p.code, name: p.name, qty: p.qty, cost: p.cost, avg, close, chg: q.chg ?? 0, hasPrice: q.close != null,
      mv, pnl: net - p.cost, pct: p.cost ? ((net - p.cost) / p.cost) * 100 : 0,
      today: rnd((q.chg ?? 0) * p.qty), be: avg / (1 - r), divAvg: (p.cost - p.cyc.div) / p.qty, div: p.div, realized: p.realized,
      // 歷史（含之前已出清的輪次）：淨投入＝所有買進成本－所有賣出淨額－所有股利
      histCost: p.allBuy - p.allSell - p.div, histAvg: (p.allBuy - p.allSell - p.div) / p.qty, allBuy: p.allBuy,
      histPnl: net - (p.allBuy - p.allSell - p.div), histPct: p.allBuy ? ((net - (p.allBuy - p.allSell - p.div)) / p.allBuy) * 100 : 0,
    });
  }
  const mv = rows.reduce((s, x) => s + x.mv, 0);
  rows.forEach((x) => (x.w = mv ? (x.mv / mv) * 100 : 0));
  return rows.sort((a, b) => b.mv - a.mv);
}

// 總覽數字
export function summary(res, rows) {
  const mv = rows.reduce((s, x) => s + x.mv, 0);
  const cost = rows.reduce((s, x) => s + x.cost, 0);
  const unreal = rows.reduce((s, x) => s + x.pnl, 0);
  const today = rows.reduce((s, x) => s + x.today, 0);
  const realized = res.realized.reduce((s, x) => s + x.pnl, 0);
  const div = res.divs.reduce((s, x) => s + x.net, 0);
  const out = { mv, cost, unreal, today, realized, div, fees: res.fees, taxes: res.taxes, hasCash: res.hasCash, cash: res.cash };
  if (res.hasCash) {
    out.total = res.cash + mv;
    out.principal = res.deposit;
    out.ret = out.total - out.principal;
  } else {
    out.total = mv;
    out.principal = cost;
    out.ret = unreal + realized + div;
  }
  out.retPct = out.principal ? (out.ret / out.principal) * 100 : 0;
  const prev = mv - today;
  out.todayPct = prev ? (today / prev) * 100 : 0;
  return out;
}

// 資產走勢：每個交易日的市值、成本（或現金＋市值、投入本金），以及當天的外部資金進出（算報酬率用）
// series: { code: [[date, close], ...] }（日期遞增）
// 回傳 [{ d, v, base, f: 外部投入（正）／取出（負）, inc: 股利收入（未記現金時，股利視為報酬領出） }]
export function history(list, series) {
  if (!list.length) return [];
  const start = list[0].date;
  const dates = [...new Set(Object.values(series).flatMap((s) => s.map((x) => x[0])))].filter((d) => d >= start).sort();
  const idx = {}, last = {};
  for (const c of Object.keys(series)) idx[c] = 0;
  const out = [];
  let i = 0;
  const pos = {}; // code -> {qty, cost}
  let cash = 0, deposit = 0;
  const hasCash = list.some((t) => t.type === 'cash');
  // 股價序列已做分割調整：分割前的市值＝當時股數 × 調整後股價 × 之後的分割比例
  const sp = list.filter((t) => t.type === 'split' && t.sfrom && t.sto);
  const fac = (c, d) => sp.reduce((m, t) => (t.code === c && t.date > d ? m * (t.sto / t.sfrom) : m), 1);
  for (const d of dates) {
    let f = 0, inc = 0;
    for (; i < list.length && list[i].date <= d; i++) {
      const t = list[i];
      if (t.type === 'cash') { cash += t.amount || 0; deposit += t.amount || 0; f += t.amount || 0; continue; }
      const p = (pos[t.code] ??= { qty: 0, cost: 0 });
      if (t.type === 'split') { if (t.sfrom && t.sto) p.qty = +(p.qty * t.sto / t.sfrom).toFixed(6); continue; }
      if (t.type === 'buy') { p.qty = q6(p.qty + t.qty); p.cost += rnd(t.price * t.qty) + (t.fee || 0); cash += settle(t); last[t.code] ??= t.price; if (!hasCash) f -= settle(t); }
      else if (t.type === 'sell') { const q = Math.min(t.qty, p.qty); const avg = p.qty ? p.cost / p.qty : 0; p.qty = q6(p.qty - q); p.cost = p.qty ? p.cost - avg * q : 0; cash += settle(t); if (!hasCash) f -= settle(t); }
      else if (t.type === 'div') { p.qty = q6(p.qty + (t.sh || 0)); const net = (t.cash || 0) - (t.fee || 0); cash += net; if (!hasCash) inc += net; }
    }
    let mv = 0, cost = 0;
    for (const [c, p] of Object.entries(pos)) {
      const s = series[c];
      if (s) { while (idx[c] < s.length && s[idx[c]][0] <= d) { last[c] = s[idx[c]][1]; idx[c]++; } }
      if (p.qty > 0) { mv += last[c] != null ? p.qty * last[c] * (sp.length ? fac(c, d) : 1) : p.cost; cost += p.cost; }
    }
    out.push(hasCash ? { d, v: rnd(cash + mv), base: rnd(deposit), f, inc: 0 } : { d, v: rnd(mv), base: rnd(cost), f, inc });
  }
  return out;
}

// 時間加權報酬率（排除資金進出的影響，才能和大盤比較）：回傳 [{ d, idx }]，idx 從 1 開始
export function twr(h) {
  const out = [];
  let idx = 1, prev = 0;
  for (const x of h) {
    const base = prev + x.f;
    if (base > 0 && out.length) idx *= 1 + (x.v + x.inc - base) / base;
    out.push({ d: x.d, idx });
    prev = x.v;
  }
  return out;
}

// 含息報酬指數：rows [[date, close]]，divs [[除權息日, 現金, 每千股配股]]；除權息當天把股利加回
export function totalReturn(rows, divs = []) {
  const dv = new Map(divs.map((x) => [x[0], x]));
  const out = [];
  let idx = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i) {
      const [d, c] = rows[i], p = rows[i - 1][1];
      const x = dv.get(d);
      const adj = x ? (c * (1 + (x[2] || 0) / 1000) + (x[1] || 0)) : c;
      if (p) idx *= adj / p;
    }
    out.push([rows[i][0], idx]);
  }
  return out;
}

// 年化報酬率（XIRR，資金加權）：flows [[date, amount]]，投入為負、取回或期末價值為正
export function xirr(flows) {
  if (flows.length < 2) return null;
  const t0 = Date.parse(flows[0][0]);
  const yrs = flows.map(([d]) => (Date.parse(d) - t0) / (365 * 864e5));
  const npv = (r) => flows.reduce((s, [, a], i) => s + a / (1 + r) ** yrs[i], 0);
  let lo = -0.9999, hi = 10;
  let flo = npv(lo), fhi = npv(hi);
  if (flo * fhi > 0) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2, fm = npv(mid);
    if (Math.abs(fm) < 1e-6) return mid;
    if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

// 依紀錄組出 XIRR 的現金流；final 為今天的期末價值
export function cashFlows(list, final, today) {
  const hasCash = list.some((t) => t.type === 'cash');
  const fl = [];
  for (const t of list) {
    if (hasCash) { if (t.type === 'cash') fl.push([t.date, -t.amount]); }
    else if (t.type === 'buy' || t.type === 'sell') fl.push([t.date, settle(t)]);
    else if (t.type === 'div') fl.push([t.date, (t.cash || 0) - (t.fee || 0)]);
  }
  fl.push([today, final]);
  fl.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return fl;
}

// 股利費用：匯費（有現金股利時）＋二代健保補充保費（單次現金＋配股面額達 2 萬元，扣 2.11%）
export function divFee(cfg, cash, sh) {
  if (cfg?.us) return rnd((cash * (cfg.divTax ?? 30)) / 100); // 美股：預扣稅
  const c = { ...DEFAULT_CFG, ...(cfg || {}) };
  const base = cash + sh * 10;
  return (cash > 0 ? c.divFee || 0 : 0) + (base >= 20000 ? Math.round(base * 0.0211) : 0);
}

// 自動登記股利：比對除權息資料和自己的部位，回傳要寫入的紀錄（新增、更新或撤銷）
// coll：全部紀錄（含已刪除），divData：{ code: [[除權息日, 每股現金, 每千股配股]] }
export function autoDividends(coll, divData, cfg, today) {
  const all = Object.values(coll || {});
  const manual = all.filter((t) => !t.del && t.type === 'div' && !t.auto);
  const out = [];
  // 目前生效的紀錄（自動紀錄會隨著逐筆處理更新，配股會影響之後的股數）
  const work = new Map(all.filter((t) => !t.del).map((t) => [t.id, t]));
  const events = [];
  for (const [code, ds] of Object.entries(divData || {})) for (const x of ds || []) if (x[0] <= today) events.push([code, ...x]);
  events.sort((a, b) => (a[1] < b[1] ? -1 : 1));
  const first = {};
  for (const t of all) if (!t.del && (t.type === 'buy') && (!first[t.code] || t.date < first[t.code])) first[t.code] = t.date;
  for (const [code, ex, cps, stk] of events) {
    const id = `ad-${code}-${ex}`;
    if (!coll[id] && !(first[code] && first[code] < ex)) continue;
    const cur = coll[id];
    if (cur && cur.del && !cur.auto) continue; // 使用者刪除過：不再自動加回
    if (cur && !cur.del && cur.ed) continue; // 使用者修改過：保留
    const prior = activeList(Object.fromEntries([...work].filter(([k, t]) => k !== id && t.date < ex)));
    const qty = compute(prior).pos[code]?.qty || 0;
    // 已經手動記過這次股利（除權息日前 5 天到後 75 天內）就不重複
    const lo = shift(ex, -5), hi = shift(ex, 75);
    const dup = manual.some((t) => t.code === code && t.date >= lo && t.date <= hi);
    if (qty <= 0 || dup) {
      if (cur && !cur.del) { const t = { id, del: 1, auto: 1 }; out.push(t); work.delete(id); }
      continue;
    }
    const cash = rnd(qty * (cps || 0)), sh = Math.floor((qty * (stk || 0)) / 1000);
    if (!cash && !sh) continue;
    const name = prior.find((t) => t.code === code && t.name)?.name || code;
    const rec = { id, type: 'div', auto: 1, ex, date: ex, code, name, hq: qty, dps: cps || 0, sps: +((stk || 0) / 100).toFixed(4), cash, sh, fee: divFee(cfg, cash, sh) };
    const same = cur && !cur.del && ['date', 'code', 'hq', 'dps', 'cash', 'sh', 'fee'].every((k) => cur[k] === rec[k]);
    if (!same) out.push({ ...rec, c: cur?.c || Date.now() });
    work.set(id, rec);
  }
  return out;
}

// 自動登記股票分割／合併（美股）：splitData = { code: [[生效日, 分割前, 分割後]] }
// 生效日前有持股才登記；使用者刪除過的不再加回
export function autoSplits(coll, splitData, today) {
  const all = Object.values(coll || {});
  const out = [];
  const first = {};
  for (const t of all) if (!t.del && t.type === 'buy' && (!first[t.code] || t.date < first[t.code])) first[t.code] = t.date;
  for (const [code, ss] of Object.entries(splitData || {})) {
    for (const [d, sf, st] of ss || []) {
      if (d > today || !sf || !st) continue;
      const id = `sp-${code}-${d}`, cur = coll[id]?.del && coll[id]?.auto ? null : coll[id];
      if (cur?.del) continue; // 使用者刪除過：不再自動加回
      // 已經手動記過同一次分割（前後 7 天內）就不重複
      if (!cur && all.some((t) => !t.del && t.type === 'split' && !t.auto && t.code === code && t.date >= shift(d, -7) && t.date <= shift(d, 7))) continue;
      if (!cur && !(first[code] && first[code] < d)) continue;
      const prior = activeList(Object.fromEntries(all.filter((t) => t.id !== id && t.date < d).map((t) => [t.id, t])));
      const qty = compute(prior).pos[code]?.qty || 0;
      if (qty <= 0) { if (cur) out.push({ id, del: 1, auto: 1 }); continue; }
      if (cur) continue;
      const name = prior.find((t) => t.code === code && t.name)?.name || code;
      out.push({ id, type: 'split', auto: 1, date: d, code, name, sfrom: sf, sto: st, c: Date.now() });
    }
  }
  return out;
}
// 股票分割或合併後不足一股的零股（例如 5 股遇 3 股分割成 2 股 → 7.5 股；25 股遇 10 併 1 → 2.5 股）：自動登記為「以現金買回」的賣出
// 分割前本來就持有小數股的（券商支援小數股）不處理
// 價格用生效日（或之後第一個交易日）的收盤價估算；使用者可改成券商實際退款金額，改過或刪除的不再覆蓋
// priceOn(code, date) → { date, close } 或 null
export function autoCashInLieu(coll, splitData, priceOn, today) {
  const out = [];
  for (const [code, ss] of Object.entries(splitData || {})) {
    for (const [d, sf, st] of ss || []) {
      if (!sf || !st || sf === st || d > today) continue;
      const id = `cil-${code}-${d}`;
      if (coll[id]) continue;
      const sp = coll[`sp-${code}-${d}`];
      if (!sp || sp.del) continue; // 沒有登記這次合併（沒持股或使用者刪了）
      const list = activeList(Object.fromEntries(Object.values(coll).filter((t) => t.date <= d).map((t) => [t.id, t])));
      const qty = compute(list).pos[code]?.qty || 0;
      const before = q6(qty * sf / st);
      const frac = q6(qty - Math.floor(qty + 1e-9));
      if (frac <= 0 || before !== Math.round(before)) continue; // 沒有零股，或分割前就是小數股
      const px = priceOn(code, d);
      if (!px?.close) continue; // 還沒有生效日的收盤價：下次再試
      out.push({ id, type: 'sell', auto: 1, date: d, code, name: sp.name || code, qty: frac, price: px.close, fee: 0, tax: 0,
        note: `${st > sf ? '分割' : '合併'}後零股以現金買回（自動，以 ${px.date} 收盤價估算，可改成實際退款）`, c: Date.now() });
    }
  }
  return out;
}
const shift = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// 某日（含）之前的持股，用於股利試算
export function qtyAt(list, code, date) {
  const r = compute(list, { upTo: date });
  return r.pos[code]?.qty || 0;
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
