// 「資產」頁：股票記帳（買賣、股利、現金）、庫存、資產與報酬率走勢、損益明細。
// 紀錄存在 store 的 'pfTx'（逐筆合併同步），設定存在 'pfCfg'，比較標的存在 'pfBench'。
import { load, loadStock, loadUS } from './data.js';
import { chartOptions } from './chart.js';
import { atr } from './indicators.js';
import { getParams } from './params.js';
import { cls, esc, fmtNum, fmtPrice, md, ymd } from './format.js';
import { bindSortBar, dragCell, enableReorder, groupOf, reorderSubset, sortBarHTML, sortCodes } from './sortlist.js';
import { isUS, U } from './market.js';
import { attachSuggest } from './suggest.js';
import { DEFAULT_CFG, DEFAULT_CFG_US, setMoneyMode, activeList, autoDividends, autoSplits, autoCashInLieu, calcFees, cashFlows, compute, divFee, history, holdings, newId, qtyAt, settle, summary, totalReturn, twr, xirr } from './portfolio.js';

const $ = (s, el = document) => el.querySelector(s);
const LWC = window.LightweightCharts;
const TABS = [['overview', '總覽'], ['hold', '庫存'], ['closed', '已實現損益'], ['detail', '損益明細']];
const TYPE = { buy: ['買進', 'b'], sell: ['賣出', 's'], div: ['股利', 'd'], cash: ['現金', 'c'], split: ['分割／合併', 'p'] };
// 美股：比較 S&P 500 等指數 ETF（價格報酬）
const BENCH = isUS ? [['SPY', 'S&P 500（SPY）', '#e2e8f0'], ['QQQ', 'Nasdaq 100（QQQ）', '#3b82f6'], ['DIA', '道瓊（DIA）', '#14b8a6'], ['SOXX', '費城半導體（SOXX）', '#ec4899']] : [['TAIEX', '加權指數', '#e2e8f0'], ['0050', '0050', '#3b82f6'], ['006208', '006208', '#14b8a6'], ['0056', '0056', '#a855f7'], ['00878', '00878', '#ec4899'], ['00981A', '00981A', '#84cc16'], ['SOX', '費城半導體', '#f97316']];
setMoneyMode(isUS); // 美股金額算到分
const R = (x) => (isUS ? Math.round(x * 100) / 100 : Math.round(x)); // 輸入的金額：台股到元、美股到分
const money = (v) => { if (v == null || Number.isNaN(v)) return '-'; const r = (isUS ? Math.round(v * 100) / 100 : Math.round(v)) || 0; return isUS ? r.toLocaleString('zh-TW', { minimumFractionDigits: Number.isInteger(r) ? 0 : 2, maximumFractionDigits: 2 }) : r.toLocaleString('zh-TW'); }; // || 0：避免顯示「-0」
const sMoney = (v) => { const r = isUS ? Math.round(v * 100) / 100 : Math.round(v); return `<span class="${cls(r)}">${r > 0 ? '+' : ''}${money(v)}</span>`; };
const sPct = (v) => { const r = Math.round((v || 0) * 100) / 100 || 0; return `<span class="${cls(r)}">${r > 0 ? '+' : ''}${r.toFixed(2)}%</span>`; };
// 股數：美股最多到小數第 5 位（去掉多餘的 0），台股為整數
const qtyNum = (q) => (q == null ? '-' : isUS ? (Math.round(q * 1e5) / 1e5 || 0).toLocaleString('zh-TW', { maximumFractionDigits: 5 }) : money(q));
const qtyTxt = (q) => `${qtyNum(q)} 股`;
const q6v = (x) => Math.round(x * 1e6) / 1e6;
// 股票名稱簡寫：美股去掉 Inc.、Corporation、Class A Common Stock 這類字尾；表格裡過長時再以「…」截斷（滑鼠停留看全名）
const SUFFIX = /[\s,]+(Inc\.?|Incorporated|Corp\.?|Corporation|Co\.?|Company|Ltd\.?|Limited|plc|N\.?V\.?|S\.?A\.?|AG|SE|Holdings?|Group|L\.?P\.?|LLC)(?=[\s,.]|$)/gi;
const shortName = (n) => {
  if (!n || !isUS) return n || '';
  let x = n.replace(/\s+(Class [A-C]\b.*|Common Stock.*|Ordinary Shares.*|American Depositary Shares?.*|Sponsored ADR.*|ADS\b.*)$/i, '');
  for (let i = 0; i < 2; i++) x = x.replace(SUFFIX, '');
  return x.replace(/\s+Trust$/i, '').replace(/[\s,.&]+$/, '').trim() || n;
};
const nameCell = (n) => `<b class="nm" title="${esc(n)}">${esc(shortName(n))}</b>`;
const todayCell = (v) => { const r = isUS ? Math.round(v * 100) / 100 : Math.round(v); return `<b class="${cls(r)}">${r > 0 ? '+' : ''}${money(v)}</b>`; };
function today() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

let ctx; // { view, store, cleanup, rerender, go }
let pending = null; // 重新整理畫面後要接著打開的視窗：{ detail: 代號 } 或 { form: 初始值, opts }
let sample = null; // 範例資料（只在記憶體，不儲存）
let lastAuto = null; // 最近一次自動登記的股利筆數（顯示提示用）

const coll = () => sample || ctx.store.get('pfTx', {});
// 台股最低手續費：整股、零股相同（舊版另存的零股最低手續費一律改用同一個值）
const cfg = () => { const c = { ...(isUS ? DEFAULT_CFG_US : DEFAULT_CFG), ...ctx.store.get('pfCfg', {}), ...(isUS ? { us: true } : {}) }; if (!isUS) c.minFeeOdd = c.minFee; return c; };

function saveRec(rec) {
  if (sample) sample = null; // 開始記帳就離開範例
  const c = ctx.store.get('pfTx', {});
  const now = Date.now();
  c[rec.id] = { ...rec, u: now, c: rec.c || now };
  ctx.store.set('pfTx', c);
}
function delRec(id) {
  const c = ctx.store.get('pfTx', {});
  c[id] = { id, u: Date.now(), del: 1 };
  ctx.store.set('pfTx', c);
}

// 可選的股票：行情裡的全部股票，加上帳本裡有、但行情沒有的（例如已下市）；持有中的排前面
function stockChoices(st) {
  const q = st.q || {}, held = new Set(Object.values(st.res?.pos || {}).filter((p) => p.qty > 0).map((p) => p.code));
  const out = Object.entries(q).map(([code, v]) => ({ code, name: v[0], sub: held.has(code) ? '持有中' : v[2] || '' }));
  for (const p of Object.values(st.res?.pos || {})) if (!q[p.code]) out.push({ code: p.code, name: p.name || p.code, sub: p.qty > 0 ? '持有中' : '' });
  return out;
}

async function quoteMap() {
  try { return (await load('quotes.json')).data || {}; } catch { return {}; }
}
async function stocksOf(codes) {
  const out = {};
  await Promise.all(codes.map(async (c) => { try { out[c] = await loadStock(c); } catch { /* 沒有資料的股票（例如已下市）用成本計 */ } }));
  return out;
}

// 依除權息資料自動登記股利；有變動就寫回（範例資料只改記憶體）
function runAuto(stocks, conf) {
  const c = coll();
  // 股票分割／合併（美股資料才有）：一律自動處理，股數才會正確
  const spData = Object.fromEntries(Object.entries(stocks).filter(([, s]) => s.splits?.length).map(([k, s]) => [k, s.splits]));
  const sp = autoSplits(c, spData, today());
  const cs = sp.length ? { ...c, ...Object.fromEntries(sp.map((r) => [r.id, r])) } : c;
  // 合併後的零股：自動登記現金買回（設定可關閉，例如券商支援小數股時）
  const priceOn = (code, d) => { const r = stocks[code]?._rows?.find((x) => x.date >= d); return r ? { date: r.date, close: r.close } : null; };
  const cil = conf.autoCil === false ? [] : autoCashInLieu(cs, spData, priceOn, today());
  const cs2 = cil.length ? { ...cs, ...Object.fromEntries(cil.map((r) => [r.id, r])) } : cs;
  const divData = Object.fromEntries(Object.entries(stocks).map(([k, s]) => [k, s.div || []]));
  const out = [...sp, ...cil, ...(conf.autoDiv === false ? [] : autoDividends(cs2, divData, conf, today()))];
  if (!out.length) return 0;
  const now = Date.now();
  const next = { ...c };
  for (const r of out) next[r.id] = { ...r, u: now };
  if (sample) sample = next; else ctx.store.set('pfTx', next);
  return out.filter((r) => !r.del && !c[r.id]).length;
}

export async function renderAssets(c, tab = 'overview') {
  ctx = c;
  if (tab === 'log' || tab === 'pnl') tab = 'detail'; // 舊網址
  if (!TABS.some((t) => t[0] === tab)) tab = 'overview';
  const view = ctx.view;
  view.innerHTML = '<section class="card"><div class="skeleton" style="height:140px"></div></section>';
  const conf = cfg();
  const codes0 = [...new Set(Object.values(coll()).filter((t) => t && !t.del && t.code).map((t) => t.code))];
  const [q, ev, stocks] = await Promise.all([quoteMap(), load('events.json').catch(() => null), stocksOf(codes0)]);
  const added = runAuto(stocks, conf);
  if (added) lastAuto = added;
  const list = activeList(coll());
  splitRecs = list.filter((t) => t.type === 'split');
  const res = compute(list);
  const price = (code) => (q[code] ? { close: q[code][3], chg: q[code][4] } : null);
  const rows = holdings(res, price, conf);
  const S = summary(res, rows);
  const t = today();
  const final = S.hasCash ? S.total : rows.reduce((s, x) => s + x.cost + x.pnl, 0);
  const days = list.length ? (Date.parse(t) - Date.parse(list[0].date)) / 864e5 : 0;
  S.xirr = list.length ? xirr(cashFlows(list, final, t)) : null;
  S.days = days;
  const st = { q, ev, list, conf, res, rows, S, stocks };

  if (!list.length) { renderEmpty(); return; }

  const stat = (k, v, sub = '') => `<div class="stat"><small>${k}</small><b class="${cls(Math.round(v))}">${v > 0 ? '+' : ''}${money(v)}</b>${sub}</div>`;
  view.innerHTML = `${sample ? '<div class="card notice">目前顯示的是<b>範例資料</b>，不會儲存。按「＋ 記一筆」開始記你自己的帳，範例就會消失。 <button class="btn ghost" id="pf-exit">離開範例</button></div>' : ''}
    ${lastAuto && !sample ? `<div class="card notice">已依除權息資料自動登記 <b>${lastAuto}</b> 筆股利，可到「損益明細」查看或修改。 <button class="btn ghost" id="pf-autook">知道了</button></div>` : ''}
    <section class="card pf-head">
      <div class="card-h"><h3>我的資產${isUS ? '<small class="muted">（美股・美元）</small>' : ''}</h3><div class="toolbar"><button class="btn primary" id="pf-add">＋ 記一筆</button><button class="btn ghost" id="pf-cfg" aria-label="設定">⚙ 設定</button></div></div>
      <div class="pf-total"><small class="muted">${S.hasCash ? '總資產（現金＋股票市值）' : '股票市值'}</small>
        <div><b class="big">${money(S.total)}</b> <span class="pf-today">今日 ${sMoney(S.today)}（${sPct(S.todayPct)}）</span></div></div>
      <div class="stats pf-stats">
        ${stat('總報酬', S.ret, sPct(S.retPct))}
        <div class="stat"><small>年化報酬率</small><b class="${cls(S.xirr)}">${S.xirr == null ? '-' : `${S.xirr > 0 ? '+' : ''}${(S.xirr * 100).toFixed(2)}%`}</b><small class="muted">${days < 90 ? '未滿 3 個月，僅供參考' : `${(days / 365).toFixed(1)} 年（XIRR）`}</small></div>
        ${stat('未實現損益', S.unreal)}
        ${stat('已實現損益', S.realized)}
        <div class="stat"><small>累積股利</small><b>${money(S.div)}</b></div>
        <div class="stat"><small>${isUS ? '手續費' : '手續費／證交稅'}</small><b>${money(S.fees)}</b><small class="muted">／${money(S.taxes)}</small></div>
        ${S.hasCash ? `<div class="stat"><small>交割戶現金</small><b class="${S.cash < 0 ? 'up' : ''}">${money(S.cash)}</b></div><div class="stat"><small>投入本金（入金−出金）</small><b>${money(S.principal)}</b></div>`
          : `<div class="stat"><small>持股成本</small><b>${money(S.cost)}</b></div>`}
      </div>
      ${res.warn.length ? `<div class="alert danger mt">${res.warn.map((w) => esc(ymd(w.msg))).join('<br>')}，請檢查紀錄。</div>` : ''}
    </section>
    <nav class="tabs">${TABS.map(([k, v]) => `<a href="#/assets/${k}" class="${k === tab ? 'on' : ''}">${v}</a>`).join('')}</nav>
    <div id="pf-body"></div>`;
  $('#pf-add', view).onclick = () => openForm({ type: 'buy' }, st);
  $('#pf-cfg', view).onclick = () => openCfg();
  if (sample) $('#pf-exit', view).onclick = () => { sample = null; ctx.rerender(); };
  $('#pf-autook', view)?.addEventListener('click', (e) => { lastAuto = null; e.target.closest('.notice').remove(); });
  const body = $('#pf-body', view);
  if (tab === 'hold') renderHold(body, st);
  else if (tab === 'closed') renderClosed(body, st);
  else if (tab === 'detail') renderDetail(body, st);
  else renderOverview(body, st);
  if (pending) {
    const p = pending; pending = null;
    setTimeout(() => (p.detail ? (st.res.pos[p.detail] || st.list.some((t) => t.code === p.detail)) && openDetail(p.detail, st) : openForm(p.form, st, p.opts)), 30);
  }
}

function renderEmpty() {
  ctx.view.innerHTML = `<section class="card"><div class="card-h"><h3>我的資產${isUS ? '<small class="muted">（美股・美元）</small>' : ''}</h3></div>
    <div class="pf-empty">
      <p>記下每一筆買進和賣出，這裡會自動算出：</p>
      ${isUS ? '<p class="muted">這裡是<b>美股</b>帳本（以美元計），和台股帳本分開記錄。</p>' : ''}<ul><li>目前庫存、平均成本、損益兩平價、未實現損益</li><li>每天的資產走勢、報酬率，並可和${isUS ? ' S&P 500、Nasdaq 100 等指數 ETF' : '大盤、0050 等 ETF'}比較</li><li>股利：依證交所、櫃買中心的除權息資料和你當時的持股<b>自動登記</b></li><li>已實現損益、年化報酬率、手續費和證交稅</li></ul>
      <p class="muted">手續費和證交稅會依你設定的券商折扣自動計算。紀錄會跟著自選股一起跨裝置同步，也包含在「設定 → 匯出」的備份裡。</p>
      <div class="toolbar mt"><button class="btn primary" id="pf-add">＋ 記第一筆</button><button class="btn" id="pf-cash">先登記入金</button><button class="btn ghost" id="pf-demo">看範例</button><button class="btn ghost" id="pf-cfg">⚙ 設定</button></div>
    </div></section>`;
  const st = { list: [], q: {} };
  quoteMap().then((q) => (st.q = q));
  $('#pf-add').onclick = () => openForm({ type: 'buy' }, st);
  $('#pf-cash').onclick = () => openForm({ type: 'cash' }, st);
  $('#pf-cfg').onclick = () => openCfg();
  $('#pf-demo').onclick = async (e) => { e.target.disabled = true; sample = await buildSample(); ctx.rerender(); };
}

// ---------------- 總覽 ----------------
function renderOverview(body, st) {
  const { rows } = st;
  const PAL = ['#f5a524', '#3b82f6', '#10b981', '#a855f7', '#ef4444', '#14b8a6', '#eab308', '#ec4899'];
  const top = rows.slice(0, 7);
  const rest = rows.slice(7).reduce((s, x) => s + x.w, 0);
  const segs = [...top.map((x, i) => ({ n: x.name, w: x.w, mv: x.mv, c: PAL[i] })), ...(rest > 0 ? [{ n: '其他', w: rest, mv: rows.slice(7).reduce((s, x) => s + x.mv, 0), c: '#475569' }] : [])];
  const divs = upcomingDivs(st);
  const bench = new Set(ctx.store.get('pfBench', isUS ? ['SPY'] : ['TAIEX', '0050']));
  body.innerHTML = `<section class="card"><div class="card-h"><h3>資產走勢</h3>
      <div class="toolbar"><div class="seg" id="pf-mode"><button data-k="ret" class="on">報酬率</button><button data-k="amt">金額</button></div>
      <div class="seg" id="pf-rng">${[['1M', '1月'], ['3M', '3月'], ['6M', '6月'], ['1Y', '1年'], ['YTD', '今年'], ['ALL', '全部']].map(([k, v]) => `<button data-k="${k}" class="${k === 'ALL' ? 'on' : ''}">${v}</button>`).join('')}</div></div></div>
      <div class="pf-bench" id="pf-bench"><small class="muted">比較：</small>${BENCH.map(([k, n, c]) => `<button data-k="${k}" class="chip ${bench.has(k) ? 'on' : ''}" style="--c:${c}"><i></i>${n}</button>`).join('')}</div>
      <div class="legend" id="pf-leg"></div>
      <div class="chart chart-pf" id="pf-chart"><div class="muted pad">計算中…</div></div>
      <p class="muted pad-s" id="pf-note"></p></section>
    <section class="card"><div class="card-h"><h3>已實現損益與股利</h3><div class="seg" id="pf-y"></div></div><div id="pf-pnl"></div></section>
    <section class="card"><div class="card-h"><h3>損益日曆</h3>
      <div class="toolbar cal-nav"><button class="btn ghost" id="cal-prev" aria-label="上個月">‹</button><b id="cal-m"></b><button class="btn ghost" id="cal-next" aria-label="下個月">›</button></div></div>
      <div class="stats cal-sum" id="cal-sum"></div><div id="pf-cal"><div class="muted pad">計算中…</div></div></section>
    ${divs.length ? `<section class="card"><div class="card-h"><h3>即將除權息</h3><small class="muted">依目前持股和公告的股利試算，除權息日過後會自動登記</small></div>
      ${divs.map((d) => `<div class="pf-div"><span><b>${esc(shortName(d.name))}</b> <small class="muted">${esc(d.code)}</small></span><span>${esc(md(d.date))} 除${d.stk ? (d.cps ? '權息' : '權') : '息'}</span>
        <span>${d.cps ? `每股 ${+d.cps.toFixed(4)} ${U.cur}` : ''}${d.stk ? `${d.cps ? '・' : ''}每千股配 ${+d.stk.toFixed(2)} 股` : ''}</span><span>預估 <b>${money(d.est)}</b> ${U.cur}${d.sh ? `＋${money(d.sh)} 股` : ''}</span></div>`).join('')}</section>` : ''}
    <section class="card"><div class="card-h"><h3>持股比重</h3><small class="muted">依市值</small></div>
      ${rows.length ? `<div class="pf-pie-wrap">${pieSVG(segs)}
      <div class="pf-alloc pf-alloc-pie">${segs.map((x) => `<div><i style="background:${x.c}"></i><span title="${esc(x.n)}">${esc(shortName(x.n))}</span><b>${x.w.toFixed(1)}%</b><small class="muted">${money(x.mv)}</small></div>`).join('')}</div></div>` : '<div class="muted pad">目前沒有庫存</div>'}
    </section>`;
  renderPnl(st);
  drawCalendar(st);
  drawTrend(st);
}

// 持股比重圓餅圖（SVG）：從 12 點鐘方向順時針，比例大的在前
function pieSVG(segs) {
  const R = 90, C = 100;
  if (segs.length === 1) return `<svg class="pf-pie" viewBox="0 0 200 200" role="img" aria-label="持股比重圓餅圖"><circle cx="${C}" cy="${C}" r="${R}" fill="${segs[0].c}"><title>${esc(segs[0].n)} 100%</title></circle></svg>`;
  const tot = segs.reduce((a, x) => a + x.w, 0) || 1;
  let a0 = -Math.PI / 2;
  const pt = (a) => `${(C + R * Math.cos(a)).toFixed(2)} ${(C + R * Math.sin(a)).toFixed(2)}`;
  const paths = segs.map((x) => {
    const a1 = a0 + (x.w / tot) * Math.PI * 2;
    const d = `M${C} ${C} L${pt(a0)} A${R} ${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1)}Z`;
    const mid = (a0 + a1) / 2, lab = x.w >= 6 ? `<text x="${(C + R * 0.62 * Math.cos(mid)).toFixed(1)}" y="${(C + R * 0.62 * Math.sin(mid)).toFixed(1)}">${x.w.toFixed(0)}%</text>` : '';
    a0 = a1;
    return `<g><path d="${d}" fill="${x.c}"><title>${esc(x.n)} ${x.w.toFixed(1)}%</title></path>${lab}</g>`;
  });
  return `<svg class="pf-pie" viewBox="0 0 200 200" role="img" aria-label="持股比重圓餅圖">${paths.join('')}</svg>`;
}

// 未來的除權息（個股資料裡的預告；沒有時退回重大訊息日程）
function upcomingDivs(st) {
  const t = today(), hi = addDays(t, 60);
  const out = [];
  for (const r of st.rows) {
    const fut = (st.stocks[r.code]?.div || []).filter((x) => x[0] > t && x[0] <= hi);
    if (fut.length) {
      for (const [d, cps, stk] of fut) out.push({ code: r.code, name: r.name, date: d, cps, stk, est: Math.round(r.qty * cps) - divFee(st.conf, Math.round(r.qty * cps), 0), sh: Math.floor((r.qty * stk) / 1000) });
      continue;
    }
    for (const e of st.ev?.stocks?.[r.code] || []) {
      if (e[1] !== 'exdiv' || e[0] <= t || e[0] > hi) continue;
      const m = /現金股利\s*([\d.]+)/.exec(e[3] || '');
      const cps = m ? +m[1] : 0;
      if (cps) out.push({ code: r.code, name: r.name, date: e[0], cps, stk: 0, est: Math.round(r.qty * cps) - divFee(st.conf, Math.round(r.qty * cps), 0), sh: 0 });
    }
  }
  return out.sort((a, b) => (a.date > b.date ? 1 : -1));
}

// 每日資產（走勢圖、損益日曆共用）
function histOf(st) {
  if (!st._hist) {
    const series = Object.fromEntries(Object.entries(st.stocks).map(([c, s]) => [c, s._rows.map((r) => [r.date, r.close])]));
    st._hist = history(st.list, series);
  }
  return st._hist;
}

// ---------------- 損益日曆：每個交易日的損益，右側為當週合計 ----------------
// 當日損益＝當日資產 − 前一日資產 − 當日資金進出（買進、賣出或入出金）＋ 當日領到的股利
function dailyPnl(st) {
  const h = histOf(st), out = new Map();
  h.forEach((x, i) => out.set(x.d, (x.v - (i ? h[i - 1].v : 0)) - x.f + (x.inc || 0)));
  return out;
}
const compact = (v) => {
  const a = Math.abs(v), sg = v > 0 ? '+' : v < 0 ? '-' : '';
  if (isUS) return a >= 1e6 ? `${sg}${(a / 1e6).toFixed(2)}M` : a >= 1e4 ? `${sg}${(a / 1e3).toFixed(1)}K` : `${sg}${a.toFixed(a >= 100 ? 0 : 2)}`;
  return a >= 1e8 ? `${sg}${(a / 1e8).toFixed(2)}億` : a >= 1e4 ? `${sg}${(a / 1e4).toFixed(a >= 1e6 ? 0 : 1)}萬` : `${sg}${Math.round(a).toLocaleString()}`;
};
function drawCalendar(st) {
  const el = $('#pf-cal');
  const pnl = dailyPnl(st);
  const days = [...pnl.keys()].sort();
  if (!days.length) { el.innerHTML = '<div class="muted pad">還沒有交易日資料</div>'; return; }
  const last = days.at(-1);
  let ym = last.slice(0, 7);
  const first = days[0].slice(0, 7);
  const mondayOf = (d) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
  const addD = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const sumRange = (a, b) => days.reduce((t, d) => (d >= a && d <= b ? t + pnl.get(d) : t), 0);
  const draw = () => {
    const [Y, M] = ym.split('-').map(Number);
    const mStart = `${ym}-01`, mEnd = new Date(Date.UTC(Y, M, 0)).toISOString().slice(0, 10);
    $('#cal-m').textContent = `${Y} 年 ${M} 月`;
    $('#cal-prev').disabled = ym <= first;
    $('#cal-next').disabled = ym >= last.slice(0, 7);
    const wk0 = mondayOf(last);
    const mSum = sumRange(mStart, mEnd), wSum = sumRange(wk0, addD(wk0, 6));
    const tDays = days.filter((d) => d >= mStart && d <= mEnd);
    const up = tDays.filter((d) => pnl.get(d) > 0).length, dn = tDays.filter((d) => pnl.get(d) < 0).length;
    const big = tDays.length ? tDays.reduce((m, d) => (Math.abs(pnl.get(d)) > Math.abs(pnl.get(m)) ? d : m)) : null;
    const big$ = (v) => `<b class="${cls(Math.round(v))}">${v > 0 ? '+' : ''}${money(v)}</b>`;
    $('#cal-sum').innerHTML = `<div class="stat"><small>${M} 月損益</small>${big$(mSum)}<small class="muted">${tDays.length} 個交易日・賺 ${up} 天・賠 ${dn} 天</small></div>
      <div class="stat"><small>本週損益</small>${big$(wSum)}<small class="muted">${md(wk0)} 起</small></div>
      ${big ? `<div class="stat"><small>${M} 月單日最大</small>${big$(pnl.get(big))}<small class="muted">${md(big)}</small></div>` : ''}`;
    // 週一到週五，右邊是週合計
    const maxAbs = Math.max(1, ...tDays.map((d) => Math.abs(pnl.get(d))));
    let html = '<div class="cal-grid"><div class="cal-h">一</div><div class="cal-h">二</div><div class="cal-h">三</div><div class="cal-h">四</div><div class="cal-h">五</div><div class="cal-h cal-wk">週合計</div>';
    for (let w = mondayOf(mStart); w <= mEnd; w = addD(w, 7)) {
      for (let k = 0; k < 5; k++) {
        const d = addD(w, k), inM = d >= mStart && d <= mEnd, v = pnl.get(d);
        if (!inM) { html += '<div class="cal-d out"></div>'; continue; }
        const a = v == null ? 0 : Math.min(1, Math.abs(v) / maxAbs);
        const bg = v == null || v === 0 ? '' : `style="background:${v > 0 ? `rgba(239,68,68,${0.1 + a * 0.4})` : `rgba(34,197,94,${0.1 + a * 0.4})`}"`;
        html += `<div class="cal-d ${d === last ? 'today' : ''} ${v == null ? 'none' : ''}" ${bg} title="${ymd(d)}${v != null ? '　' + (v > 0 ? '+' : '') + money(v) : '　休市或無資料'}"><small>${+d.slice(8)}</small><b>${v == null ? '' : compact(v)}</b></div>`;
      }
      const ws = sumRange(w < mStart ? mStart : w, addD(w, 6) > mEnd ? mEnd : addD(w, 6));
      const has = days.some((d) => d >= w && d <= addD(w, 6) && d >= mStart && d <= mEnd);
      html += `<div class="cal-d cal-wk"><b class="${cls(Math.round(ws))}">${has ? compact(ws) : ''}</b></div>`;
    }
    el.innerHTML = html + '</div><p class="muted pad-s">當日損益＝收盤資產 − 前一日資產 − 當天買賣或入出金的資金進出（含當天領到的股利）。紅色為賺、綠色為賠，顏色越深金額越大；週合計只算這個月內的天數。</p>';
  };
  draw();
  const mv = (n) => { const [Y, M] = ym.split('-').map(Number); const t = new Date(Date.UTC(Y, M - 1 + n, 1)); ym = t.toISOString().slice(0, 7); draw(); };
  $('#cal-prev').onclick = () => mv(-1);
  $('#cal-next').onclick = () => mv(1);
}

async function drawTrend(st) {
  const el = $('#pf-chart');
  const h = histOf(st);
  if (!el.isConnected) return;
  el.innerHTML = '';
  if (h.length < 2) { el.innerHTML = '<div class="muted pad">交易日數還不夠，下一個交易日起會開始畫出走勢</div>'; return; }
  const tw = twr(h);
  // 比較標的：加權指數（價格指數）、ETF（含息）
  const benchData = {};
  const loadBench = async (k) => {
    if (benchData[k]) return benchData[k];
    try {
      if (k === 'SOX') { const { rows } = await loadUS('index/SOXX.json'); benchData[k] = new Map(rows.map((r) => [r[0], r[4]])); } // 費半：以 SOXX 代表，資料在私人儲存庫
      else if (k === 'TAIEX') { const { rows } = await load('index/TAIEX.json'); benchData[k] = new Map(rows.map((r) => [r[0], r[4]])); }
      else { const s = await loadStock(k); benchData[k] = new Map(totalReturn(s._rows.map((r) => [r.date, r.close]), s.div || [])); }
    } catch { benchData[k] = new Map(); }
    return benchData[k];
  };
  const chart = LWC.createChart(el, chartOptions({ timeScale: { borderColor: '#1e293b', rightOffset: 2 }, handleScroll: false, handleScale: false }));
  ctx.cleanup.push(() => chart.remove());
  const fmtM = { type: 'custom', formatter: (v) => money(v) };
  const fmtP = { type: 'custom', formatter: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%` };
  let lines = [];
  let mode = 'ret', rng = 'ALL';
  const leg = $('#pf-leg');
  const label = st.S.hasCash ? ['總資產', '投入本金'] : ['市值', '成本'];
  const clear = () => { lines.forEach((s) => chart.removeSeries(s)); lines = []; };
  let showAt = () => {};
  const draw = async () => {
    const t = h.at(-1).d;
    const lo = { '1M': addDays(t, -31), '3M': addDays(t, -92), '6M': addDays(t, -183), '1Y': addDays(t, -366), YTD: `${t.slice(0, 4)}-01-01` }[rng] || '';
    const H = h.filter((x) => x.d >= lo);
    const T = tw.filter((x) => x.d >= lo);
    if (H.length < 2) { leg.textContent = '這段期間的資料不足'; return; }
    clear();
    $('#pf-bench').hidden = mode !== 'ret';
    if (mode === 'amt') {
      const area = chart.addAreaSeries({ lineColor: '#f5a524', topColor: 'rgba(245,165,36,.28)', bottomColor: 'rgba(245,165,36,.02)', lineWidth: 2, priceFormat: fmtM });
      const base = chart.addLineSeries({ color: '#8592a6', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: fmtM });
      area.setData(H.map((x) => ({ time: x.d, value: x.v })));
      base.setData(H.map((x) => ({ time: x.d, value: x.base })));
      lines = [area, base];
      const by = new Map(H.map((x) => [x.d, x]));
      showAt = (d) => { const p = by.get(d) || H.at(-1); leg.innerHTML = `<span>${ymd(p.d)}</span><span>${label[0]} <b>${money(p.v)}</b></span><span>${label[1]} <b>${money(p.base)}</b></span><span>損益 ${sMoney(p.v - p.base)}</span>`; };
      $('#pf-note').textContent = `${st.S.hasCash ? '金色為總資產（交割戶現金＋股票市值），灰色虛線為投入本金。' : '金色為股票市值，灰色虛線為持股成本。登記入金後會改為顯示總資產與投入本金。'}以每日收盤價計算。`;
    } else {
      const i0 = T[0].idx;
      const mine = T.map((x) => ({ time: x.d, value: (x.idx / i0 - 1) * 100 }));
      const vals = { mine: new Map(mine.map((x) => [x.time, x.value])) };
      const me = chart.addLineSeries({ color: '#f5a524', lineWidth: 3, priceFormat: fmtP });
      me.setData(mine);
      me.createPriceLine({ price: 0, color: '#475569', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      lines = [me];
      const on = BENCH.filter(([k]) => $(`#pf-bench [data-k="${k}"]`).classList.contains('on'));
      for (const [k, , c] of on) {
        const m = await loadBench(k);
        if (mode !== 'ret') return; // 載入期間已切換
        let last = null, b0 = null;
        const data = [];
        for (const x of T) { last = m.get(x.d) ?? last; if (last == null) continue; b0 ??= last; data.push({ time: x.d, value: (last / b0 - 1) * 100 }); }
        if (!data.length) continue;
        const s = chart.addLineSeries({ color: c, lineWidth: 1.5, priceFormat: fmtP, priceLineVisible: false });
        s.setData(data);
        lines.push(s);
        vals[k] = new Map(data.map((x) => [x.time, x.value]));
      }
      showAt = (d) => {
        d = vals.mine.has(d) ? d : mine.at(-1).time;
        const f = (v) => (v == null ? '-' : `<span class="${cls(v)}">${v > 0 ? '+' : ''}${v.toFixed(2)}%</span>`);
        leg.innerHTML = `<span>${ymd(d)}</span><span><i class="dot" style="background:#f5a524"></i>我的 <b>${f(vals.mine.get(d))}</b></span>${on.map(([k, n, c]) => `<span><i class="dot" style="background:${c}"></i>${n} ${f(vals[k]?.get(d))}</span>`).join('')}`;
      };
      $('#pf-note').textContent = '以時間加權報酬率計算（排除入金、加碼等資金進出的影響），可直接和大盤比較；起點為所選期間的第一天。加權指數為價格指數（不含息），ETF 以含息報酬計算。'
        + (isUS ? '' : on.some(([k]) => k === 'SOX') ? (vals.SOX ? '費城半導體以 SOXX 價格代表（美國收盤，依日期對齊）。' : '費城半導體需要先完成「設定 → 美股資料」才有資料。') : '');
    }
    chart.timeScale().fitContent();
    showAt(null);
  };
  chart.subscribeCrosshairMove((p) => {
    if (!p?.time) return showAt(null);
    showAt(typeof p.time === 'string' ? p.time : `${p.time.year}-${String(p.time.month).padStart(2, '0')}-${String(p.time.day).padStart(2, '0')}`);
  });
  const segClick = (id, fn) => $(id).addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $(`${id} .on`)?.classList.remove('on'); b.classList.add('on'); fn(b.dataset.k); });
  segClick('#pf-mode', (k) => { mode = k; draw(); });
  segClick('#pf-rng', (k) => { rng = k; draw(); });
  $('#pf-bench').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    b.classList.toggle('on');
    ctx.store.set('pfBench', [...$('#pf-bench').querySelectorAll('.on')].map((x) => x.dataset.k));
    draw();
  });
  await draw();
}

// 已實現損益與股利（總覽內）
function renderPnl(st) {
  const { res } = st;
  const years = [...new Set([...res.realized, ...res.divs].map((x) => x.date.slice(0, 4)))].sort().reverse();
  let y = years[0] || 'all';
  $('#pf-y').innerHTML = [...years.slice(0, 4).map((x) => [x, x]), ['all', '全部']].map(([k, v]) => `<button data-k="${k}" class="${k === y ? 'on' : ''}">${v}</button>`).join('');
  const draw = () => {
    const inY = (x) => y === 'all' || x.date.startsWith(y);
    const R = res.realized.filter(inY), D = res.divs.filter(inY);
    const txY = st.list.filter((t) => inY(t) && (t.type === 'buy' || t.type === 'sell'));
    const fee = txY.reduce((s, t) => s + (t.fee || 0), 0), tax = txY.reduce((s, t) => s + (t.tax || 0), 0);
    const rp = R.reduce((s, x) => s + x.pnl, 0), dv = D.reduce((s, x) => s + x.net, 0);
    const win = R.filter((x) => x.pnl > 0).length;
    const months = {};
    for (const x of R) (months[x.date.slice(0, 7)] ??= { r: 0, d: 0 }).r += x.pnl;
    for (const x of D) (months[x.date.slice(0, 7)] ??= { r: 0, d: 0 }).d += x.net;
    let ms = Object.keys(months).sort();
    if (y !== 'all') ms = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
    else ms = ms.slice(-12);
    const tot = (m) => (months[m] ? months[m].r + months[m].d : 0);
    const mx = Math.max(1, ...ms.map((m) => Math.abs(tot(m))));
    $('#pf-pnl').innerHTML = `<div class="stats pf-stats">
        <div class="stat"><small>已實現損益</small><b class="${cls(rp)}">${rp > 0 ? '+' : ''}${money(rp)}</b><small class="muted">${R.length} 筆賣出・勝率 ${R.length ? Math.round((win / R.length) * 100) : 0}%</small></div>
        <div class="stat"><small>股利收入（扣除費用）</small><b>${money(dv)}</b><small class="muted">${D.length} 筆</small></div>
        <div class="stat"><small>合計</small><b class="${cls(rp + dv)}">${rp + dv > 0 ? '+' : ''}${money(rp + dv)}</b></div>
        <div class="stat"><small>${isUS ? '手續費' : '手續費／證交稅'}</small><b>${money(fee)}</b><small class="muted">／${money(tax)}</small></div></div>
      ${ms.length ? `<h4>每月（已實現＋股利）</h4><div class="pf-months">${ms.map((m) => { const v = tot(m); return `<div title="${m}：${money(v)}">${v ? `<em class="${cls(v)}">${Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + '萬' : money(v)}</em>` : ''}<span class="${v >= 0 ? 'up-bg' : 'down-bg'}" style="height:${v ? Math.max(3, (Math.abs(v) / mx) * 80) : 0}%"></span><small>${+m.slice(5)}月</small></div>`; }).join('')}</div>` : ''}
      <p class="muted pad-s">每筆明細在「損益明細」分頁。</p>`;
  };
  draw();
  $('#pf-y').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#pf-y .on')?.classList.remove('on'); b.classList.add('on'); y = b.dataset.k; draw(); });
}

// ---------------- 庫存 ----------------
// 庫存的「歷史」欄位（含已出清的輪次）
const histCells = (r) => `<td class="hist"><b>${r.histAvg == null ? '' : fmtNum(r.histAvg, 2)}</b><small class="muted">${money(r.histCost)}</small></td>
      <td class="hist"><b class="${cls(Math.round(r.histPnl))}">${r.histPnl > 0 ? '+' : ''}${money(r.histPnl)}</b><small>${sPct(r.histPct)}</small></td>`;
const sumHist = (rs) => { const hc = rs.reduce((t, r) => t + r.histCost, 0), hp = rs.reduce((t, r) => t + r.histPnl, 0), ab = rs.reduce((t, r) => t + r.allBuy, 0); return { histAvg: null, histCost: hc, histPnl: hp, histPct: ab ? (hp / ab) * 100 : 0 }; };

const CL_SORTS = [['end', '最近賣出日', -1], ['total', '總損益', -1], ['pct', '報酬率', -1], ['realized', '價差損益', -1], ['cost', '成本', -1],
  ['proceeds', '賣出所得', -1], ['days', '持有天數', -1], ['status', '持有中優先', -1], ['code', '股票代號', 1]];
const HOLD_SORTS = [['mv', '市值', -1], ['manual', '自訂順序'], ['group', '族群'], ['pnl', '損益', -1], ['pct', '報酬率', -1], ['histPnl', '歷史損益', -1], ['histPct', '歷史報酬率', -1], ['today', '今日損益', -1], ['chgp', '今日漲跌幅', -1], ['qty', '股數', -1], ['code', '股票代號', 1]];
let holdEditing = false;

function renderHold(body, st) {
  const { rows, q } = st;
  const divSoon = new Set(upcomingDivs(st).map((d) => d.code));
  const sst = ctx.store.get('pfSort', { k: 'mv', dir: -1 });
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const get = (c, k) => {
    const r = byCode.get(c);
    if (k === 'group') return groupOf(q[c]);
    if (k === 'code') return c;
    if (k === 'chgp') return q[c]?.[5] ?? null;
    return r[k];
  };
  const codes = sortCodes(rows.map((r) => r.code), sst, get, ctx.store.get('pfOrder', []), ctx.store.get('pfGroups', []));
  const editing = holdEditing && (sst.k === 'manual' || sst.k === 'group');
  const row = (c) => { const r = byCode.get(c); return `<tr data-code="${esc(r.code)}" ${sst.k === 'group' ? `data-g="${esc(get(c, 'group'))}"` : ''}>${editing ? dragCell() : ''}
      <td class="wname">${nameCell(r.name)}<small class="muted">${esc(r.code)}${divSoon.has(r.code) ? ' <span class="kind exdiv">除權息</span>' : ''}</small></td>
      <td><b>${qtyNum(r.qty)}</b>${isUS ? '' : `<small class="muted">${r.qty >= 1000 ? `${+(r.qty / 1000).toFixed(3)} 張` : '零股'}</small>`}</td>
      <td>${r.hasPrice ? `<b class="${cls(r.chg)}">${fmtPrice(r.close)}</b>` : '<b class="muted" title="資料裡找不到這個代號的收盤價，市值與損益暫以成本計算">暫無報價</b>'}<small class="muted">${fmtNum(r.avg, 2)}</small></td>
      <td>${r.hasPrice ? `${todayCell(r.today)}<small>${sPct(r.close - r.chg ? (r.chg / (r.close - r.chg)) * 100 : 0)}</small>` : '<span class="muted">—</span>'}</td>
      <td><b>${money(r.mv)}</b><small class="muted">${money(r.cost)}</small></td>
      <td><b class="${cls(Math.round(r.pnl))}">${r.pnl > 0 ? '+' : ''}${money(r.pnl)}</b><small>${sPct(r.pct)}</small></td>
      ${histCells(r)}</tr>`; };
  let tbody = '';
  if (sst.k === 'group') {
    const groups = [];
    for (const c of codes) { const g = get(c, 'group'); if (groups.at(-1)?.[0] !== g) groups.push([g, []]); groups.at(-1)[1].push(c); }
    tbody = groups.map(([g, cs]) => {
      const rs = cs.map((c) => byCode.get(c));
      const mv = rs.reduce((s, r) => s + r.mv, 0), cost = rs.reduce((s, r) => s + r.cost, 0), pnl = rs.reduce((s, r) => s + r.pnl, 0);
      const td = rs.reduce((s, r) => s + (r.today || 0), 0), tdBase = rs.reduce((s, r) => s + (r.mv - (r.today || 0)), 0);
      return `<tr class="grp" data-group="${esc(g)}">${editing ? dragCell('拖曳整個族群') : ''}<td colspan="3"><b>${esc(g)}</b> <small class="muted">${cs.length} 檔・占 ${st.S.mv ? ((mv / st.S.mv) * 100).toFixed(1) : 0}%</small></td>
        <td>${todayCell(td)}<small>${sPct(tdBase ? (td / tdBase) * 100 : 0)}</small></td><td><b>${money(mv)}</b><small class="muted">${money(cost)}</small></td><td><b class="${cls(Math.round(pnl))}">${pnl > 0 ? '+' : ''}${money(pnl)}</b><small>${sPct(cost ? (pnl / cost) * 100 : 0)}</small></td>${histCells(sumHist(rs))}</tr>${cs.map(row).join('')}`;
    }).join('');
  } else tbody = codes.map(row).join('');
  body.innerHTML = `<section class="card"><div class="card-h"><h3>庫存</h3><small class="muted">${rows.length} 檔・點一下看明細${st.conf.netUnreal ? '・損益已扣除預估賣出手續費與證交稅' : ''}</small></div>
    ${rows.length ? `${sortBarHTML('psort', HOLD_SORTS, sst, editing)}${editing ? `<p class="muted pad-s">按住 ⋮⋮ 拖曳，或用 ▲▼ 調整${sst.k === 'group' ? '；拖曳族群標題可移動整個族群，股票只能在同族群內移動' : ''}。</p>` : ''}
    <div class="pf-hold-scroll"><table class="tbl rank pf-tbl ${editing ? 'editing' : ''}"><thead><tr>${editing ? '<th></th>' : ''}<th>股票</th><th>股數</th><th>現價<small>均價</small></th><th>今日損益<small>漲跌幅</small></th><th>市值<small>成本</small></th><th>損益<small>報酬率</small></th><th class="hist">歷史均價<small>歷史成本</small></th><th class="hist">歷史損益<small>報酬率</small></th></tr></thead><tbody>
    ${tbody}
    </tbody><tfoot><tr>${editing ? '<td></td>' : ''}<td>合計</td><td></td><td></td><td>${todayCell(st.S.today)}<small>${sPct(st.S.todayPct)}</small></td><td><b>${money(st.S.mv)}</b><small class="muted">${money(st.S.cost)}</small></td><td><b class="${cls(st.S.unreal)}">${st.S.unreal > 0 ? '+' : ''}${money(st.S.unreal)}</b><small>${sPct(st.S.cost ? (st.S.unreal / st.S.cost) * 100 : 0)}</small></td>${histCells(sumHist(rows))}</tr></tfoot></table></div>
    <p class="muted pad-s">均價、成本、損益只計算目前這一輪（上次出清後）的持股。<b>歷史</b>欄位把同一檔股票之前已出清的交易也算進來：歷史成本＝所有買進成本－所有賣出所得－所有股利，歷史均價＝歷史成本 ÷ 目前股數（負數代表早已回本），歷史損益＝目前市值－歷史成本，歷史報酬率以所有買進成本計算。</p>`
    : '<div class="muted pad">目前沒有庫存</div>'}</section>`;
  bindSortBar('psort', HOLD_SORTS, sst, (next, act) => {
    if (act === 'toggle') holdEditing = !holdEditing; else { ctx.store.set('pfSort', next); holdEditing = false; }
    renderHold(body, st);
  });
  const tb = $('.pf-tbl tbody', body);
  if (tb && editing) enableReorder(tb, {
    onRows: (cs) => ctx.store.set('pfOrder', reorderSubset(sortCodes(rows.map((r) => r.code), { k: 'manual' }, get, ctx.store.get('pfOrder', [])), cs)),
    onGroups: (gs) => ctx.store.set('pfGroups', gs),
  });
  body.onclick = (e) => { if (editing) return; const tr = e.target.closest('tr[data-code]'); if (tr) openDetail(tr.dataset.code, st); };
}

// ATR 停損停利（以平均成本為進場價；參數與技術分析的「⚙ 參數」共用）
function atrBlock(r, s) {
  const rows = s?._rows || [];
  const P = getParams(ctx.store).atr;
  if (rows.length < P.n + 1 || !(r.avg > 0)) return '';
  const a = atr(rows, P.n).at(-1);
  if (!a) return '';
  const sl = r.avg - P.sl * a, tp = r.avg + P.tp * a;
  const qty = r.qty, d = 2;
  const risk = (sl - r.avg) * qty, gain = (tp - r.avg) * qty;
  const dist = (px, k) => {
    if (!r.hasPrice) return '-';
    const v = Math.abs((px - r.close) / r.close * 100).toFixed(2);
    if (k === 'sl') return r.close > px ? `再跌 ${v}%` : `<span class="down">已跌破 ${v}%</span>`;
    return r.close < px ? `再漲 ${v}%` : `<span class="up">已超過 ${v}%</span>`;
  };
  const near = r.hasPrice && r.close <= sl ? '<b class="down">已跌破停損</b>' : r.hasPrice && r.close >= tp ? '<b class="up">已達停利</b>' : '';
  return `<div class="pf-atr"><div class="pf-atr-h"><b>ATR 停損停利</b><small class="muted">ATR${P.n} ${fmtNum(a, d)}（${((a / (r.close || r.avg)) * 100).toFixed(1)}%）・以平均成本 ${fmtNum(r.avg, 2)} 為進場價</small>${near}</div>
    <div class="q-grid pf-grid"><div><small>停損價（−${P.sl}ATR）</small><b class="down">${fmtNum(sl, 2)}</b><small class="muted">${sMoney(risk)}</small></div>
    <div><small>停利價（＋${P.tp}ATR）</small><b class="up">${fmtNum(tp, 2)}</b><small class="muted">${sMoney(gain)}</small></div>
    <div><small>距停損</small><b>${dist(sl, 'sl')}</b></div>
    <div><small>距停利</small><b>${dist(tp, 'tp')}</b></div></div></div>`;
}

function openDetail(code, st) {
  const r = st.rows.find((x) => x.code === code);
  const p = st.res.pos[code];
  const txs = st.list.filter((t) => t.code === code).reverse();
  const pnlOf = new Map(st.res.realized.map((x) => [x.id, x]));
  const cell = (k, v) => `<div><small>${k}</small><b>${v}</b></div>`;
  const box = modal(`<div class="card-h"><h3>${esc(p?.name || code)} <small class="muted">${esc(code)}</small></h3><button class="x" data-close aria-label="關閉">✕</button></div>
    ${r ? `<div class="q-grid pf-grid">${cell('持有股數', qtyTxt(r.qty))}${cell('平均成本', fmtNum(r.avg, 2))}${cell('扣除股利後成本', fmtNum(r.divAvg, 2))}${cell('損益兩平價', fmtNum(r.be, 2))}
      ${cell('現價', r.hasPrice ? fmtPrice(r.close) : '<span class="muted">暫無報價</span>')}${cell('市值', money(r.mv))}${cell('未實現損益', sMoney(r.pnl))}${cell('報酬率', sPct(r.pct))}</div>` : '<p class="muted">目前未持有</p>'}
    <div class="kv"><span>已領股利 <b>${money(p?.div || 0)}</b></span><span>已實現損益 ${sMoney(p?.realized || 0)}</span></div>
    ${r ? atrBlock(r, st.stocks?.[code]) : ''}
    <h4>交易紀錄</h4><div class="pf-log">${txs.map((t) => logRow(t, pnlOf)).join('')}</div>
    <div class="modal-act"><a class="btn" href="#/stock/${esc(code)}">看個股</a><button class="btn" data-t="div">登記股利</button><button class="btn" data-t="sell">賣出</button><button class="btn primary" data-t="buy">買進</button></div>`);
  // 從明細開的表單：儲存或取消後回到這個明細
  box.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { box.remove(); openForm({ type: b.dataset.t, code }, st, { from: code }); }));
  box.querySelector('.pf-log').addEventListener('click', (e) => { const x = e.target.closest('[data-id]'); if (x) { box.remove(); openForm(coll()[x.dataset.id], st, { from: code }); } });
}

// ---------------- 已實現損益（出清的輪次） ----------------
function renderClosed(body, st) {
  const C = [...st.res.closed, ...(st.res.partial || [])].sort((a, b) => (a.end < b.end ? 1 : -1));
  if (!C.length) { body.innerHTML = '<section class="card"><div class="card-h"><h3>已實現損益</h3></div><div class="muted pad">還沒有賣出過股票。賣出（不論是否賣光）後，賣出部分的成本、所得與損益會整理在這裡。</div></section>'; return; }
  const years = [...new Set(C.map((x) => x.end.slice(0, 4)))].sort().reverse();
  let y = 'all';
  body.innerHTML = `<section class="card"><div class="card-h"><h3>已實現損益</h3><div class="seg" id="pf-cy">${[['all', '全部'], ...years.map((x) => [x, x])].map(([k, v]) => `<button data-k="${k}" class="${k === y ? 'on' : ''}">${v}</button>`).join('')}</div></div>
    <p class="muted pad-s">同一檔股票合併成一列，點一下看每一輪的損益與所有紀錄。一輪＝從第一次買進到全部賣出（<b>已出清</b>）；還沒賣完、但已經賣出一部分的是<b>持有中</b>，只計算賣出的部分。依每一輪最後一次賣出的日期歸年度。</p>
    <div id="pf-cl"></div></section>`;
  let sst = ctx.store.get('pfClSort', { k: 'end', dir: -1 });
  const keyOf = (x, k) => (k === 'status' ? (x.open ? 1 : 0) : k === 'code' ? x.code : x[k] ?? 0);
  // 同一檔股票的各輪合併成一列
  const groupOf = (xs) => {
    const m = new Map();
    for (const x of xs) {
      const g = m.get(x.code) || { code: x.code, name: x.name, cyc: [], start: x.start, end: x.end, sellQty: 0, cost: 0, fees: 0, proceeds: 0, sellAmt: 0, realized: 0, div: 0, total: 0, days: 0, open: false };
      g.cyc.push(x);
      if (x.start < g.start) g.start = x.start;
      if (x.end > g.end) { g.end = x.end; g.name = x.name || g.name; }
      g.sellQty = q6v(g.sellQty + x.sellQty); g.cost += x.cost; g.fees += x.fees; g.proceeds += x.proceeds; g.sellAmt += x.sellAvg * x.sellQty;
      g.realized += x.realized; g.div += x.div; g.total += x.total; g.days += x.days; g.open ||= !!x.open;
      m.set(x.code, g);
    }
    return [...m.values()].map((g) => Object.assign(g, { pct: g.cost ? (g.total / g.cost) * 100 : 0, sellAvg: g.sellQty ? g.sellAmt / g.sellQty : 0, avgCost: g.sellQty ? g.cost / g.sellQty : 0,
      cyc: g.cyc.sort((a, b) => (a.end < b.end ? 1 : -1)) }));
  };
  let G = [];
  const draw = () => {
    const X = C.filter((x) => y === 'all' || x.end.startsWith(y));
    G = groupOf(X).sort((a, b) => { const va = keyOf(a, sst.k), vb = keyOf(b, sst.k); return (va > vb ? 1 : va < vb ? -1 : 0) * sst.dir || (a.end < b.end ? 1 : -1); });
    const tot = G.reduce((t, x) => t + x.total, 0), cost = G.reduce((t, x) => t + x.cost, 0), win = G.filter((x) => x.total > 0).length;
    const avgDays = X.length ? X.reduce((t, x) => t + x.days, 0) / X.length : 0;
    $('#pf-cl').innerHTML = `<div class="stats pf-stats">
        <div class="stat"><small>總損益（含股利）</small><b class="${cls(tot)}">${tot > 0 ? '+' : ''}${money(tot)}</b>${sPct(cost ? (tot / cost) * 100 : 0)}</div>
        <div class="stat"><small>股票檔數</small><b>${G.length}</b><small class="muted">共 ${X.length} 輪・賺錢 ${win} 檔・勝率 ${G.length ? Math.round((win / G.length) * 100) : 0}%</small></div>
        <div class="stat"><small>已賣出部分的成本</small><b>${money(cost)}</b></div>
        <div class="stat"><small>平均每輪持有</small><b>${Math.round(avgDays)} 天</b></div></div>
      ${sortBarHTML('clsort', CL_SORTS, sst, false)}
      <div class="scroll"><table class="tbl pf-tbl pf-ctbl"><thead><tr><th>股票</th><th>期間<small>輪數</small></th><th>賣出股數</th><th>買進均價<small>成本</small></th><th>賣出均價<small>賣出所得</small></th><th>現價<small>較賣出均價</small></th><th>價差損益<small>股利</small></th><th>總損益<small>報酬率</small></th></tr></thead><tbody>
      ${G.map((x, i) => `<tr data-g="${i}"><td class="wname">${nameCell(x.name)}<small class="muted">${esc(x.code)}${x.open ? ' <span class="kind k-conf">持有中</span>' : ''}</small></td>
        <td><b>${esc(x.start.slice(2).replace(/-/g, '/'))}～${esc(x.end.slice(5).replace('-', '/'))}</b><small class="muted">${x.cyc.length} 輪</small></td>
        <td><b>${qtyNum(x.sellQty)}</b></td>
        <td><b>${fmtNum(x.avgCost, 2)}</b><small class="muted">${money(x.cost)}</small></td>
        <td><b>${fmtNum(x.sellAvg, 2)}</b><small class="muted">${money(x.proceeds)}</small></td>
        ${(() => { const c = st.q?.[x.code]?.[3]; return c ? `<td><b class="${cls(st.q[x.code][4])}">${fmtPrice(c)}</b><small>${x.sellAvg ? sPct((c / x.sellAvg - 1) * 100) : ''}</small></td>` : '<td><span class="muted" title="資料裡找不到這個代號的收盤價">暫無報價</span></td>'; })()}
        <td><b class="${cls(x.realized)}">${x.realized > 0 ? '+' : ''}${money(x.realized)}</b><small class="muted">${x.div ? '股利 ' + money(x.div) : '—'}</small></td>
        <td><b class="${cls(x.total)}">${x.total > 0 ? '+' : ''}${money(x.total)}</b><small>${sPct(x.pct)}</small></td></tr>`).join('')}</tbody></table></div>
      <p class="muted pad-s">已出清的一輪：成本含買進手續費（配股以 0 成本計入），總損益＝價差損益＋這一輪領到的股利。持有中：成本＝賣出股數 × 賣出當時的平均成本，手續費是賣出手續費與稅，股利等出清時再計入。合併列的買進均價＝成本合計 ÷ 賣出股數合計；賣出所得都已扣賣出手續費與證交稅。現價是最新收盤價（顏色依當日漲跌），下方百分比是現價比賣出均價高或低多少，可以看出賣出後股價的走勢。</p>`;
  };
  const bind = () => bindSortBar('clsort', CL_SORTS, sst, (next) => { sst = next; ctx.store.set('pfClSort', next); draw(); bind(); });
  draw();
  bind();
  $('#pf-cy').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#pf-cy .on').classList.remove('on'); b.classList.add('on'); y = b.dataset.k; draw(); bind(); });
  // 點一列：列出這檔股票的每一輪，以及所有相關紀錄
  $('#pf-cl').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-g]'); if (!tr) return;
    const g = G[+tr.dataset.g];
    const all = coll();
    const ids = new Set(g.cyc.flatMap((x) => x.ids));
    const recs = [...ids].map((id) => all[id]).filter((t) => t && !t.del).sort((a, b) => (a.date < b.date ? 1 : -1));
    const pnlOf = new Map(st.res.realized.map((r) => [r.id, r]));
    const box = modal(`<div class="card-h"><h3>${esc(g.name)} <small class="muted">${esc(g.code)}・共 ${g.cyc.length} 輪</small></h3><button class="x" data-close aria-label="關閉">✕</button></div>
      <div class="kv"><span>成本 <b>${money(g.cost)}</b></span><span>賣出所得 <b>${money(g.proceeds)}</b></span><span>股利 <b>${money(g.div)}</b></span><span>總損益 ${sMoney(g.total)}（${sPct(g.pct)}）</span></div>
      <h4>每一輪</h4>
      <div class="pf-cyc-wrap"><table class="tbl pf-tbl pf-cyc"><thead><tr><th>期間</th><th>狀態</th><th>賣出股數</th><th>成本</th><th>賣出所得</th><th>總損益<small>報酬率</small></th></tr></thead><tbody>
        ${g.cyc.map((x) => `<tr><td><b>${esc(x.start.slice(2).replace(/-/g, '/'))}～${esc(x.end.slice(2).replace(/-/g, '/'))}</b><small class="muted">${x.days} 天</small></td>
          <td><span class="kind ${x.open ? 'k-conf' : 'k-ex'}">${x.open ? `持有中・剩 ${qtyNum(x.holdQty)} 股` : '已出清'}</span></td><td>${qtyNum(x.sellQty)}</td><td>${money(x.cost)}</td><td>${money(x.proceeds)}</td>
          <td><b class="${cls(x.total)}">${x.total > 0 ? '+' : ''}${money(x.total)}</b><small>${sPct(x.pct)}</small></td></tr>`).join('')}</tbody></table></div>
      <h4>所有紀錄</h4><div class="pf-log">${recs.map((t) => logRow(t, pnlOf)).join('')}</div>
      <div class="modal-act"><a class="btn" href="#/stock/${esc(g.code)}">看個股</a><button class="btn" data-close>關閉</button></div>`);
    box.querySelector('.pf-log').addEventListener('click', (ev) => { const r = ev.target.closest('[data-id]'); if (r) { box.remove(); openForm(coll()[r.dataset.id], st); } });
  });
}

// ---------------- 損益明細（所有紀錄＋每筆賣出損益） ----------------
// 分割／合併換算倍數：這筆紀錄之後所有分割的「分割後 ÷ 分割前」相乘
let splitRecs = [];
const splitFactor = (code, date) => splitRecs.reduce((m, x) => (x.code === code && x.date > date && x.sfrom && x.sto ? m * (x.sto / x.sfrom) : m), 1);

function logRow(t, pnlOf) {
  const [tn0, tc] = TYPE[t.type];
  const tn = t.type === 'split' ? (t.sto < t.sfrom ? '合併' : '分割') : tn0;
  let main = '', amt = 0, extra = '';
  if (t.type === 'buy' || t.type === 'sell') {
    // 之後有分割／合併：顯示換算到現在基準的股數與價格（點進去編輯時仍是原始成交的股數與價格）
    const f = splitFactor(t.code, t.date);
    const q = f === 1 ? t.qty : q6v(t.qty * f), px = f === 1 ? t.price : t.price / f;
    main = `${qtyTxt(q)} × ${fmtPrice(+px.toFixed(isUS ? 4 : 2))}${t.dt ? '（當沖）' : ''}・費 ${money(t.fee || 0)}${t.tax ? `・稅 ${money(t.tax)}` : ''}`
      + (f === 1 ? '' : `<span class="pf-orig" title="原始成交：${qtyNum(t.qty)} 股 × ${fmtPrice(t.price)}">${f > 1 ? '已依分割換算' : '已依合併換算'}（原 ${qtyNum(t.qty)} 股 × ${fmtPrice(t.price)}）</span>`);
    amt = settle(t);
    const r = pnlOf?.get(t.id);
    if (r) extra = `<small>損益 ${sMoney(r.pnl)}（${sPct(r.pct)}）</small>`;
  } else if (t.type === 'div') {
    main = [t.dps ? `每股 ${+t.dps.toFixed(4)} ${U.cur} × ${qtyTxt(t.hq)}` : '', t.cash && !t.dps ? `現金 ${money(t.cash)}` : '', t.sh ? `配股 ${money(t.sh)} 股` : '', t.fee ? `${isUS ? '預扣稅' : '費用'} ${money(t.fee)}` : ''].filter(Boolean).join('・');
    amt = (t.cash || 0) - (t.fee || 0);
  } else if (t.type === 'split') {
    main = `${t.sto > t.sfrom ? '分割' : '合併'} ${+t.sfrom} 股 → ${+t.sto} 股${t.after != null ? `・持股 ${qtyTxt(t.before)} → ${qtyTxt(t.after)}` : ''}`;
  } else { main = t.amount >= 0 ? '入金' : '出金'; amt = t.amount; }
  return `<div class="pf-row" data-id="${esc(t.id)}"><span class="muted">${esc(md(t.date))}</span><span class="pft ${tc}">${tn}</span>
    <span class="pf-main"><b>${t.code ? esc(shortName(t.name) || t.code) : esc(t.note || '交割戶')}${t.auto ? ' <span class="pf-auto">自動</span>' : ''}</b><small class="muted">${main}${t.code && t.note ? '・' + esc(t.note) : ''}</small></span>
    <span class="pf-amt">${t.type === 'split' ? '<b class="muted">—</b>' : `<b class="${amt > 0 ? 'up' : amt < 0 ? 'down' : ''}">${amt > 0 ? '+' : ''}${money(amt)}</b>`}${extra}</span></div>`;
}

function renderDetail(body, st) {
  const years = [...new Set(st.list.map((t) => t.date.slice(0, 4)))].sort().reverse();
  let f = 'all', kw = '', y = 'all';
  const pnlOf = new Map(st.res.realized.map((x) => [x.id, x]));
  body.innerHTML = `<section class="card"><div class="card-h"><h3>損益明細</h3><small class="muted">金額為交割金額（收入紅、支出綠）；賣出另列實現損益；點一下可修改或刪除</small></div>
    <div class="toolbar"><div class="seg" id="pf-f">${[['all', '全部'], ['trade', '買賣'], ['sell', '賣出損益'], ['div', '股利'], ['cash', '現金']].map(([k, v]) => `<button data-k="${k}" class="${k === f ? 'on' : ''}">${v}</button>`).join('')}</div>
      <select id="pf-yr" class="pf-kw pf-yr"><option value="all">全部年份</option>${years.map((x) => `<option>${x}</option>`).join('')}</select>
      <input id="pf-kw" class="pf-kw" type="search" placeholder="篩選股票代號或名稱"></div>
    <div class="pf-sum" id="pf-sum"></div>
    <div id="pf-list"></div></section>`;
  const draw = () => {
    const k = kw.trim().toLowerCase();
    const ok = (t) => (f === 'all' || (f === 'trade' ? t.type === 'buy' || t.type === 'sell' : t.type === f))
      && (y === 'all' || t.date.startsWith(y))
      && (!k || (t.code || '').toLowerCase().includes(k) || (t.name || '').toLowerCase().includes(k));
    const xs = st.list.filter(ok).reverse();
    const rp = xs.reduce((s, t) => s + (pnlOf.get(t.id)?.pnl || 0), 0);
    const dv = xs.filter((t) => t.type === 'div').reduce((s, t) => s + (t.cash || 0) - (t.fee || 0), 0);
    const fee = xs.reduce((s, t) => s + (t.type === 'div' ? 0 : t.fee || 0), 0), tax = xs.reduce((s, t) => s + (t.tax || 0), 0);
    $('#pf-sum').innerHTML = `<span>${xs.length} 筆</span><span>已實現 ${sMoney(rp)}</span><span>股利 <b>${money(dv)}</b></span><span>手續費 <b>${money(fee)}</b></span>${isUS ? `<span>股利預扣稅 <b>${money(xs.reduce((a, t) => a + (t.type === 'div' ? t.fee || 0 : 0), 0))}</b></span>` : `<span>證交稅 <b>${money(tax)}</b></span>`}`;
    const byM = {};
    for (const t of xs) (byM[t.date.slice(0, 7)] ??= []).push(t);
    $('#pf-list').innerHTML = xs.length ? Object.entries(byM).map(([m, a]) => `<h4 class="pf-month">${m.replace('-', ' 年 ')} 月</h4><div class="pf-log">${a.map((t) => logRow(t, pnlOf)).join('')}</div>`).join('') : '<div class="muted pad">沒有符合的紀錄</div>';
  };
  draw();
  $('#pf-f').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#pf-f .on').classList.remove('on'); b.classList.add('on'); f = b.dataset.k; draw(); });
  $('#pf-yr').addEventListener('change', (e) => { y = e.target.value; draw(); });
  $('#pf-kw').addEventListener('input', (e) => { kw = e.target.value; draw(); });
  // 篩選欄也列出帳本裡的股票供點選
  const kwEl = $('#pf-kw');
  attachSuggest(kwEl, { source: async () => Object.values(st.res.pos).map((p) => ({ code: p.code, name: p.name || p.code, sub: p.qty > 0 ? '持有中' : '已出清' })),
    onPick: (it) => { kwEl.value = it.code; kw = it.code; draw(); } });
  $('#pf-list').addEventListener('click', (e) => { const x = e.target.closest('[data-id]'); if (x) openForm(coll()[x.dataset.id], st); });
}

// ---------------- 對話框 ----------------
// onClose：使用者按 ✕／取消／點背景關閉時呼叫（程式自己移除時不呼叫）
function modal(html, onClose) {
  document.querySelector('.modal')?.remove();
  const box = document.createElement('div');
  box.className = 'modal';
  box.innerHTML = `<div class="modal-card pf-modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(box);
  box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('[data-close]')) { box.remove(); onClose?.(); } });
  return box;
}

// 分割／合併紀錄：只能查看或刪除（股數由比例自動計算）
function openSplit(rec, st) {
  const info = st?.res?.splits?.find((x) => x.id === rec.id);
  const box = modal(`<div class="card-h"><h3>${esc(rec.name || rec.code)} <small class="muted">${esc(rec.code)}</small></h3><button class="x" data-close aria-label="關閉">✕</button></div>
    <div class="kv"><span>生效日 <b>${esc(ymd(rec.date))}</b></span><span>比例 <b>${+rec.sfrom} → ${+rec.sto}</b>（${rec.sto > rec.sfrom ? '股票分割' : '股票合併（反分割）'}）</span>
      ${info ? `<span>持股 <b>${qtyTxt(info.before)} → ${qtyTxt(info.after)}</b></span>` : ''}</div>
    <p class="pf-autonote">這筆是依分割資料<b>自動登記</b>的：持股依比例調整，總成本不變，所以平均成本會跟著變。分割或合併後不足一股的零股，會自動登記一筆「現金買回」的賣出（以生效日收盤價估算，可點進去改成券商實際退款；設定裡可關閉）。</p>
    <div class="modal-act"><button class="btn ghost danger" id="sp-del">刪除</button><button class="btn" data-close>關閉</button></div>`);
  $('#sp-del', box).addEventListener('click', () => {
    if (!confirm('確定刪除這筆分割紀錄？刪除後不會再自動加回，持股會以未分割的股數計算。')) return;
    if (sample) { delete sample[rec.id]; } else delRec(rec.id);
    box.remove();
    ctx.rerender();
  });
}

function openForm(init, st, opts = {}) {
  if (!init) return;
  const from = opts.from;
  if (init.type === 'split' && init.auto) return openSplit(init, st);
  const editing = !!init.id;
  const rec = { date: today(), ...init };
  const q = st.q || {};
  let type = rec.type;
  // 台股預設以「股」輸入（可切換成張）
  let unit = 'sh';
  const box = modal(`<div class="card-h"><h3>${editing ? '修改紀錄' : '記一筆'}</h3><button class="x" data-close aria-label="關閉">✕</button></div>
    ${editing ? '' : `<div class="seg pf-type" id="f-type">${Object.entries(TYPE).map(([k, [n]]) => `<button type="button" data-k="${k}" class="${k === type ? 'on' : ''}">${n}</button>`).join('')}</div>`}
    ${rec.auto ? `<p class="pf-autonote">這筆是依${rec.ex ? ` ${esc(rec.ex)} ` : ''}除權息資料和當時持股<b>自動登記</b>的（日期為除權息日）。${rec.ed ? '你已修改過，之後不會再自動更新。' : '修改後就不會再自動更新；刪除後也不會再自動加回。'}</p>` : ''}
    <form id="pf-form" class="form pf-form" autocomplete="off"></form>`, from ? () => openDetail(from, st) : null);
  const form = $('#pf-form', box);
  const nameOf = (c) => q[c]?.[0] || st.res?.pos?.[c]?.name || '';
  // 用最新的帳本計算（剛用「儲存並再記一筆」存的買進也要算進去）
  const held = (c, d) => (c ? qtyAt(activeList(coll()).filter((t) => t.id !== rec.id), c, d || '9999') : 0);

  const draw = () => {
    const isTrade = type === 'buy' || type === 'sell';
    const codeVal = rec.code ? `${rec.code} ${rec.name || nameOf(rec.code)}`.trim() : '';
    form.innerHTML = `
      <label>日期<input type="date" id="f-date" value="${esc(rec.date)}" required></label>
      ${type !== 'cash' ? `<label>股票<input id="f-code" value="${esc(codeVal)}" placeholder="輸入代號或名稱" required autocapitalize="off" spellcheck="false"><small class="muted" id="f-held"></small></label>` : ''}
      ${isTrade ? `<div class="pf-qty"><label>數量${isUS ? '（股）' : ''}<input type="number" id="f-qty" min="${isUS ? '0.00001' : '1'}" step="${isUS ? 'any' : '1'}" inputmode="decimal" required value="${rec.qty ? (unit === 'lot' ? rec.qty / 1000 : rec.qty) : ''}"></label>
          ${isUS ? '' : `<div class="seg" id="f-unit"><button type="button" data-k="lot" class="${unit === 'lot' ? 'on' : ''}">張</button><button type="button" data-k="sh" class="${unit === 'sh' ? 'on' : ''}">股</button></div>`}
          ${type === 'sell' ? '<button type="button" class="btn ghost" id="f-all">全部賣出</button>' : ''}</div>
        <label>成交價<input type="number" id="f-price" min="0" step="0.01" inputmode="decimal" required value="${rec.price ?? ''}"></label>
        ${type === 'sell' && !isUS ? `<label class="chk"><input type="checkbox" id="f-dt" ${rec.dt ? 'checked' : ''}> 當沖（證交稅減半）</label>` : ''}
        <div class="${type === 'sell' && !isUS ? 'pf-two' : ''}"><label>手續費${isUS ? '（美元）' : ''}<input type="number" id="f-fee" min="0" step="${isUS ? '0.01' : '1'}" inputmode="decimal" value="${rec.fee ?? ''}"></label>
          ${type === 'sell' && !isUS ? `<label>證交稅<input type="number" id="f-tax" min="0" step="1" inputmode="numeric" value="${rec.tax ?? ''}"></label>` : ''}</div>
        <p class="pf-calc" id="f-calc"></p>` : ''}
      ${type === 'div' ? `<div class="pf-two"><label>除權息前持有股數<input type="number" id="f-hq" min="0" step="${isUS ? 'any' : '1'}" inputmode="decimal" value="${rec.hq ?? ''}"></label>
          <label>每股現金股利（${U.cur}）<input type="number" id="f-dps" min="0" step="0.0001" inputmode="decimal" value="${rec.dps ?? ''}"></label></div>
        <div class="pf-two"><label>現金股利合計（${U.cur}）<input type="number" id="f-cash" min="0" step="${isUS ? '0.01' : '1'}" inputmode="numeric" value="${rec.cash ?? ''}"></label>
          <label>每股股票股利（${U.cur}）<input type="number" id="f-sps" min="0" step="0.0001" inputmode="decimal" value="${rec.sps ?? ''}"></label></div>
        <div class="pf-two"><label>配股股數<input type="number" id="f-sh" min="0" step="1" inputmode="numeric" value="${rec.sh ?? ''}"></label>
          <label>${isUS ? '預扣稅與費用' : '費用（匯費、二代健保）'}<input type="number" id="f-fee" min="0" step="${isUS ? '0.01' : '1'}" inputmode="numeric" value="${rec.fee ?? ''}"></label></div>
        ${isUS ? '<p class="muted pad-s">填持股與每股股利會自動算出合計；台灣居民的美股現金股利通常會被預扣 30% 稅（可在設定調整比例），實際金額以入帳為準，可直接修改。</p>' : `<p class="muted pad-s">填持股與每股股利會自動算出合計與配股（每股股票股利 1 元＝每千股配 100 股）。費用含匯費（可在設定調整），單次股利達 2 萬元另預估 2.11% 二代健保補充保費；實際金額以入帳為準，可直接修改。一般不需要手動登記：除權息日過後會依交易所資料自動登記。</p>`}` : ''}
      ${type === 'cash' ? `<div class="seg" id="f-dir"><button type="button" data-k="in" class="${(rec.amount ?? 1) >= 0 ? 'on' : ''}">入金</button><button type="button" data-k="out" class="${(rec.amount ?? 1) < 0 ? 'on' : ''}">出金</button></div>
        <label>金額（${U.cur}）<input type="number" id="f-amt" min="${isUS ? '0.01' : '1'}" step="${isUS ? '0.01' : '1'}" inputmode="numeric" required value="${rec.amount ? Math.abs(rec.amount) : ''}"></label>
        <p class="muted pad-s">登記交割戶的入金與出金後，總資產會改為「現金＋股票市值」，並以投入本金計算報酬率。</p>` : ''}
      ${type === 'split' ? `<div class="pf-two"><label>分割前（股）<input type="number" id="f-sf" min="0.0001" step="any" inputmode="decimal" value="${rec.sfrom ?? ''}" placeholder="例如 1"></label>
          <label>分割後（股）<input type="number" id="f-st" min="0.0001" step="any" inputmode="decimal" value="${rec.sto ?? ''}" placeholder="例如 10"></label></div>
        <label>或直接填處理後的持股<input type="number" id="f-after" min="0" step="any" inputmode="decimal" placeholder="不知道比例時，填券商帳戶顯示的新股數"></label>
        <p class="pf-calc" id="f-sp"></p>
        <p class="muted pad-s">股票分割：1 股變 10 股，填「1 → 10」。股票合併（反分割、台股減資換發）：10 股併成 1 股，填「10 → 1」。總成本不變、平均成本跟著調整。${isUS ? '美股的分割與合併會依資料<b>自動登記</b>，通常不需要手動記；資料漏掉或比例特殊時才用這裡。' : ''}減資退還的現金請另外記一筆「股利」的現金部分。</p>` : ''}
      <label>備註<input id="f-note" value="${esc(rec.note || '')}" placeholder="選填"></label>
      <p class="err pad-s" id="f-err"></p>
      <div class="modal-act">${editing ? '<button type="button" class="btn ghost danger" id="f-del">刪除</button>' : ''}<button type="button" class="btn" data-close>取消</button><button class="btn primary" type="submit">儲存</button>${editing ? '' : '<button class="btn primary ghost-p" type="submit" id="f-again" title="儲存後馬上開一筆新的（沿用類型與日期）">儲存並再記一筆</button>'}</div>`;
    wire();
    // 股票欄：每打一個字就列出可能的股票
    const fc = $('#f-code', form);
    if (fc) attachSuggest(fc, { source: async () => stockChoices(st), onPick: (it) => { fc.value = `${it.code} ${it.name}`; fc.dispatchEvent(new Event('input', { bubbles: true })); $('#f-qty', form)?.focus(); } });
  };

  const parseCode = () => {
    const v = ($('#f-code', form)?.value || '').trim();
    if (!v) return '';
    const c = v.split(/\s+/)[0].toUpperCase();
    if (q[c] || st.res?.pos?.[c]) return c;
    const hit = Object.entries(q).find(([, x]) => x[0] === v || x[0] === v.split(/\s+/)[1]);
    return hit ? hit[0] : c;
  };
  const num = (id) => { const v = $(id, form)?.value; return v === '' || v == null ? null : +v; };
  let feeDirty = editing, taxDirty = editing, cashDirty = editing && rec.type === 'div', shDirty = cashDirty, divFeeDirty = cashDirty;

  const recalc = () => {
    const code = parseCode();
    const date = $('#f-date', form).value;
    const hEl = $('#f-held', form);
    if (hEl) hEl.textContent = code ? `${nameOf(code) || '（查無此代號，仍可記錄）'}・${date ? ymd(date) + ' 時' : '目前'}持有 ${qtyTxt(held(code, date))}` : '';
    if (type === 'buy' || type === 'sell') {
      const qty = (num('#f-qty') || 0) * (unit === 'lot' ? 1000 : 1);
      const price = num('#f-price') || 0;
      const f = calcFees(cfg(), { side: type, code, price, qty, dayTrade: $('#f-dt', form)?.checked });
      if (!feeDirty) $('#f-fee', form).value = f.amt ? f.fee : '';
      if (type === 'sell' && !taxDirty && $('#f-tax', form)) $('#f-tax', form).value = f.amt ? f.tax : '';
      const t = { type, qty, price, fee: num('#f-fee') || 0, tax: num('#f-tax') || 0 };
      $('#f-calc', form).innerHTML = qty && price ? `成交金額 <b>${money(price * qty)}</b>・${type === 'buy' ? '應付' : '應收'} <b>${money(Math.abs(settle(t)))}</b> ${U.cur}` : '';
    } else if (type === 'split') {
      const h = held(code, addDays(date || today(), -1));
      const sf = num('#f-sf'), stv = num('#f-st');
      $('#f-sp', form).innerHTML = h && sf && stv ? `持股 <b>${qtyTxt(h)}</b> → <b>${qtyTxt(+(h * stv / sf).toFixed(6))}</b>` : h ? `生效日前持股 <b>${qtyTxt(h)}</b>` : '';
    } else if (type === 'div') {
      const hq = num('#f-hq'), dps = num('#f-dps'), sps = num('#f-sps');
      if (!cashDirty && hq != null && dps != null) $('#f-cash', form).value = Math.round(hq * dps);
      if (!shDirty && hq != null && sps != null) $('#f-sh', form).value = Math.floor((hq * sps) / 10);
      const cash = num('#f-cash') || 0;
      if (!divFeeDirty) $('#f-fee', form).value = divFee(cfg(), cash, num('#f-sh') || 0);
    }
  };

  const wire = () => {
    form.querySelectorAll('input').forEach((i) => i.addEventListener('input', (e) => {
      const id = e.target.id;
      if (id === 'f-fee') { feeDirty = true; divFeeDirty = true; }
      if (id === 'f-tax') taxDirty = true;
      if (id === 'f-cash') cashDirty = true;
      if (id === 'f-sh') shDirty = true;
      if (id === 'f-after') { // 直接填新股數 → 換算成比例
        const h = held(parseCode(), addDays($('#f-date', form).value || today(), -1)), a = num('#f-after');
        if (h && a) { $('#f-sf', form).value = h; $('#f-st', form).value = a; }
      }
      if (id === 'f-sf' || id === 'f-st') $('#f-after', form).value = '';
      if ((id === 'f-code' || id === 'f-date') && type === 'div' && !editing) { const c = parseCode(); if (c) $('#f-hq', form).value = held(c, addDays($('#f-date', form).value || today(), -1)) || held(c, '9999'); }
      recalc();
    }));
    $('#f-dt', form)?.addEventListener('change', recalc);
    $('#f-unit', form)?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-k]'); if (!b || b.dataset.k === unit) return;
      const v = num('#f-qty');
      unit = b.dataset.k;
      $('#f-unit .on', form).classList.remove('on'); b.classList.add('on');
      if (v != null) $('#f-qty', form).value = unit === 'lot' ? v / 1000 : v * 1000;
      $('#f-qty', form).step = unit === 'lot' ? '0.001' : '1';
      recalc();
    });
    if (unit === 'lot' && $('#f-qty', form)) $('#f-qty', form).step = '0.001';
    $('#f-all', form)?.addEventListener('click', () => {
      const h = held(parseCode(), $('#f-date', form).value);
      if (!h) return;
      $('#f-qty', form).value = unit === 'lot' ? h / 1000 : h;
      recalc();
    });
    $('#f-dir', form)?.addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#f-dir .on', form).classList.remove('on'); b.classList.add('on'); });
    $('#f-del', form)?.addEventListener('click', () => {
      if (!confirm(`確定刪除這筆紀錄？刪除後其他已同步的裝置也會一起刪除。${rec.auto ? '\n這筆自動登記的股利刪除後不會再自動加回。' : ''}`)) return;
      delRec(rec.id); box.remove(); if (from) pending = { detail: from }; ctx.rerender();
    });
    if (type === 'div' && !editing && rec.code && $('#f-hq', form).value === '') $('#f-hq', form).value = held(rec.code, addDays(rec.date, -1)) || held(rec.code, '9999');
    recalc();
  };

  $('#f-type', box)?.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    // 保留已填的日期、股票
    rec.date = $('#f-date', form)?.value || rec.date;
    const c = parseCode(); if (c) { rec.code = c; rec.name = nameOf(c); }
    type = b.dataset.k;
    $('#f-type .on', box).classList.remove('on'); b.classList.add('on');
    feeDirty = taxDirty = cashDirty = shDirty = divFeeDirty = false;
    draw();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = (m) => { $('#f-err', form).textContent = m; };
    const out = { id: rec.id || newId(), c: rec.c, type, date: $('#f-date', form).value, note: $('#f-note', form).value.trim() || undefined };
    if (rec.auto) Object.assign(out, { auto: 1, ex: rec.ex, ed: 1 });
    if (!out.date) return err('請填日期');
    if (type !== 'cash') {
      out.code = parseCode();
      if (!out.code) return err('請填股票代號');
      out.name = nameOf(out.code) || out.code;
    }
    if (type === 'split') {
      out.sfrom = num('#f-sf'); out.sto = num('#f-st');
      if (!out.sfrom || !out.sto || out.sfrom <= 0 || out.sto <= 0) return err('請填分割前與分割後的股數比例，或直接填處理後的持股');
      if (!held(out.code, addDays(out.date, -1))) return err(`${ymd(out.date)} 前沒有持有這檔股票`);
    }
    if (type === 'buy' || type === 'sell') {
      out.qty = isUS ? Math.round((num('#f-qty') || 0) * 1e5) / 1e5 : Math.round((num('#f-qty') || 0) * (unit === 'lot' ? 1000 : 1));
      out.price = num('#f-price');
      if (!out.qty || out.qty <= 0) return err('請填數量');
      if (!out.price || out.price <= 0) return err('請填成交價');
      out.fee = R(num('#f-fee') || 0);
      if (type === 'sell') {
        out.tax = R(num('#f-tax') || 0);
        if ($('#f-dt', form)?.checked) out.dt = 1;
        const h = held(out.code, out.date);
        if (out.qty > h + 1e-9) return err(`賣出股數超過 ${ymd(out.date)} 時的持股（${qtyNum(h)} 股）。若是先賣後買的當沖，請先記買進。`);
      }
    } else if (type === 'div') {
      out.cash = R(num('#f-cash') || 0);
      out.sh = Math.round(num('#f-sh') || 0);
      out.fee = R(num('#f-fee') || 0);
      for (const k of ['hq', 'dps', 'sps']) { const v = num('#f-' + k); if (v != null) out[k] = v; }
      if (!out.cash && !out.sh) return err('請填現金股利或配股股數');
    } else if (type === 'cash') {
      const a = R(num('#f-amt') || 0);
      if (!a) return err('請填金額');
      out.amount = $('#f-dir .on', form).dataset.k === 'out' ? -a : a;
    }
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    saveRec(out);
    box.remove();
    // 「儲存並再記一筆」：沿用類型與日期；從個股明細開的（或原本就帶股票的）也沿用股票。畫面更新後再打開，持股才是最新的
    if (e.submitter?.id === 'f-again') pending = { form: { type, date: out.date, ...((from || init.code) && out.code ? { code: out.code } : {}) }, opts };
    else if (from) pending = { detail: from };
    ctx.rerender();
  });
  draw();
  setTimeout(() => (editing ? null : (type === 'cash' ? $('#f-amt', form) : $('#f-code', form))?.focus()), 50);
}

function openCfgUS() {
  const c = cfg();
  const box = modal(`<div class="card-h"><h3>美股帳本設定</h3><button class="x" data-close aria-label="關閉">✕</button></div>
    <form class="form" id="cfg-form">
      <div class="pf-two pf-top"><label>手續費率（%）<input type="number" id="c-rate" min="0" max="5" step="0.001" inputmode="decimal" value="${c.feeRate ?? 0}"></label>
        <label>最低手續費（美元／筆）<input type="number" id="c-min" min="0" step="0.01" inputmode="decimal" value="${c.minFee ?? 0}"></label></div>
      <small class="muted pf-hint">例如複委託 0.1% 填 0.1；美國券商零手續費填 0。</small>
      <label>股利預扣稅率（%）<input type="number" id="c-dtax" min="0" max="100" step="1" value="${c.divTax ?? 30}"><small class="muted">台灣居民的美股現金股利一般預扣 30%。</small></label>
      <label class="chk"><input type="checkbox" id="c-auto" ${c.autoDiv !== false ? 'checked' : ''}> 依配息資料自動登記股利（並扣除預扣稅）</label>
      <label class="chk"><input type="checkbox" id="c-cil" ${c.autoCil !== false ? 'checked' : ''}> 股票分割或合併後不足一股的零股，自動登記為現金買回（券商支援小數股的話請關閉）</label>
      <label class="chk"><input type="checkbox" id="c-net" ${c.netUnreal ? 'checked' : ''}> 未實現損益扣除預估的賣出手續費</label>
      <p class="muted pad-s">美股帳本以美元計，和台股帳本分開。預設零手續費；手續費設定只影響之後新增的紀錄，以及未實現損益的試算。股票分割／合併會自動調整持股股數；分割或合併後的零股預設自動以現金買回登記。</p>
      <div class="modal-act"><button type="button" class="btn" data-close>取消</button><button class="btn primary">儲存</button></div></form>`);
  $('#cfg-form', box).addEventListener('submit', (e) => {
    e.preventDefault();
    ctx.store.set('pfCfg', { us: true, feeRate: Math.max(0, +$('#c-rate', box).value || 0), minFee: Math.max(0, +$('#c-min', box).value || 0),
      divTax: Math.min(100, Math.max(0, +$('#c-dtax', box).value || 0)), netUnreal: $('#c-net', box).checked, autoDiv: $('#c-auto', box).checked, autoCil: $('#c-cil', box).checked });
    box.remove();
    ctx.rerender();
  });
}

function openCfg() {
  if (isUS) return openCfgUS();
  const c = cfg();
  const box = modal(`<div class="card-h"><h3>資產設定</h3><button class="x" data-close aria-label="關閉">✕</button></div>
    <form class="form" id="cfg-form">
      <label>券商手續費折扣（折）<input type="number" id="c-disc" min="0.1" max="10" step="0.01" inputmode="decimal" value="${+(c.disc * 10).toFixed(2)}"><small class="muted">例如 2.8 折填 2.8；沒有折扣填 10。公定費率為成交金額 0.1425%。</small></label>
      <label>最低手續費（元）<input type="number" id="c-min" min="0" step="1" value="${c.minFee}"><small class="muted">手續費＝成交金額 × 0.1425% × 折扣，不足最低手續費時以最低手續費收取（整股、零股相同，法規為 20 元）。</small></label>
      <label class="chk"><input type="checkbox" id="c-net" ${c.netUnreal ? 'checked' : ''}> 未實現損益扣除預估的賣出手續費與證交稅</label>
      <label class="chk"><input type="checkbox" id="c-auto" ${c.autoDiv !== false ? 'checked' : ''}> 依除權息資料自動登記股利</label>
      <label>股利匯費（元／次）<input type="number" id="c-dfee" min="0" step="1" value="${c.divFee ?? 10}"><small class="muted">券商或股務代理發放現金股利時扣的匯費，常見為 10 元。</small></label>
      <p class="muted pad-s">證交稅：股票 0.3%、當沖 0.15%、ETF 0.1%。手續費設定只影響之後新增的紀錄（已存的紀錄維持原本的金額），以及未實現損益的試算。</p>
      <div class="modal-act"><button type="button" class="btn" data-close>取消</button><button class="btn primary">儲存</button></div></form>`);
  $('#cfg-form', box).addEventListener('submit', (e) => {
    e.preventDefault();
    const disc = Math.min(10, Math.max(0.1, +$('#c-disc', box).value || 10)) / 10;
    const minFee = +$('#c-min', box).value || 0;
    ctx.store.set('pfCfg', { disc, minFee, minFeeOdd: minFee, netUnreal: $('#c-net', box).checked, autoDiv: $('#c-auto', box).checked, divFee: +$('#c-dfee', box).value || 0 });
    box.remove();
    ctx.rerender();
  });
}

// ---------------- 範例 ----------------
async function buildSampleUS() {
  // 示範：NVDA、WMT 買在分割前（買進價為當時的實際價格，之後自動登記分割）
  const plan = [['AAPL', 260, 40], ['SPY', 235, 20], ['NVDA', 215, 6], ['MSFT', 150, 10], ['WMT', 200, 30], ['AAPL', 90, 15]];
  const stk = {};
  for (const c of new Set([...plan.map((p) => p[0]), 'TSLA'])) { try { stk[c] = await loadStock(c); } catch { /* 略過 */ } }
  const q = await quoteMap();
  const out = {};
  let n = 0;
  const add = (r) => { const id = 'demo' + n++; out[id] = { id, u: 1, c: n, ...r }; };
  const at = (c, back) => { const R = stk[c]?._rows; if (!R?.length) return null; return R[Math.max(0, R.length - 1 - back)]; };
  // 股價是分割調整後的；換回當時的實際價格
  const raw = (c, r) => +(r.close * (stk[c]?.splits || []).reduce((m, [d, f, t]) => (d > r.date ? m * (t / f) : m), 1)).toFixed(2);
  const first = at('AAPL', 270);
  if (!first) return {};
  add({ type: 'cash', date: first.date, amount: 50000, note: '匯入美股帳戶' });
  for (const [code, back, qty] of plan) { const r = at(code, back); if (r) add({ type: 'buy', date: r.date, code, name: q[code]?.[0] || code, qty, price: raw(code, r), fee: 0 }); }
  for (const [back, side, qty] of [[200, 'buy', 25], [40, 'sell', 25]]) {
    const r = at('TSLA', back); if (r) add({ type: side, date: r.date, code: 'TSLA', name: q.TSLA?.[0] || 'TSLA', qty, price: raw('TSLA', r), fee: 0, ...(side === 'sell' ? { tax: 0 } : {}) });
  }
  // 股利與分割由示範資料自動登記
  return out;
}

async function buildSample() {
  if (isUS) return buildSampleUS();
  const plan = [['2330', 260, 1000], ['0050', 235, 2000], ['2317', 215, 3000], ['2454', 150, 100], ['2330', 90, 500]];
  const rowsOf = {};
  for (const c of new Set(plan.map((p) => p[0]))) { try { rowsOf[c] = (await loadStock(c))._rows; } catch { /* 略過 */ } }
  const q = await quoteMap();
  const out = {};
  let n = 0;
  const add = (r) => { const id = 'demo' + n++; out[id] = { id, u: 1, c: n, ...r }; };
  const at = (c, back) => { const R = rowsOf[c]; if (!R?.length) return null; return R[Math.max(0, R.length - 1 - back)]; };
  const first = at('2330', 270) || at(plan[0][0], 270);
  if (!first) return {};
  add({ type: 'cash', date: first.date, amount: 3000000, note: '開戶入金' });
  const C = cfg();
  for (const [code, back, qty] of plan) {
    const r = at(code, back); if (!r) continue;
    const f = calcFees(C, { side: 'buy', code, price: r.close, qty });
    add({ type: 'buy', date: r.date, code, name: q[code]?.[0] || code, qty, price: r.close, fee: f.fee });
  }
  // 2454：出清一輪後再買回（示範「已實現損益」與「歷史」欄位）
  for (const [back, side, qty] of [[40, 'sell', 100], [12, 'buy', 200]]) {
    const r = at('2454', back); if (!r) continue;
    const f = calcFees(C, { side, code: '2454', price: r.close, qty });
    add({ type: side, date: r.date, code: '2454', name: q['2454']?.[0] || '2454', qty, price: r.close, fee: f.fee, ...(side === 'sell' ? { tax: f.tax } : {}) });
  }
  const s = at('2317', 60);
  if (s) { const f = calcFees(C, { side: 'sell', code: '2317', price: s.close, qty: 1000 }); add({ type: 'sell', date: s.date, code: '2317', name: q['2317']?.[0] || '2317', qty: 1000, price: s.close, fee: f.fee, tax: f.tax }); }
  return out;
}
