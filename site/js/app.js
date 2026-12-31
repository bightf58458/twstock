import { demoMode, getMeta, load, loadStock, loadTW, usDataError } from './data.js';
import * as sync from './sync.js';
import { raw, upgradeLocal } from './storage.js';
import { DEFAULT_WATCH, MKT, U, isUS, mkKey } from './market.js';
import { KChart, PANES, chartOptions, maButtons } from './chart.js';
import { getParams, openParams, paramSummary } from './params.js';
import { aggregate, kd, sma } from './indicators.js';
import { cls, esc, fmtNum, fmtPrice, fmtSigned, fmtVol, fmtYi, md, ymd } from './format.js';
import { renderAssets } from './assets.js';
import { renderChipsUS, renderEventsUS, renderFundUS } from './us-stock.js';
import { bindSortBar, dragCell, enableReorder, groupOf, reorderSubset, sortBarHTML, sortCodes } from './sortlist.js';
import { DEFAULT_CFG, activeList, compute, holdings } from './portfolio.js';

const $ = (s, el = document) => el.querySelector(s);
let view = $('#view');
// 網站版本（每次改版時更新）
export const APP_VERSION = '1.3.4';
let cleanup = [];
const LWC = window.LightweightCharts;

// ---------------- 偏好（存在瀏覽器） ----------------
// 使用者資料一律經由 store 讀寫：自動納入跨裝置同步與匯出／匯入（規則見 storage.js）
upgradeLocal(); // 舊版格式的資料先轉成目前格式
const store = {
  // 自選、資產等依市場分開存（美股名稱加 @us，見 market.js）
  get(k, d) { const v = raw.get(mkKey(k), d); return v ?? d; },
  set(k, v) { raw.set(mkKey(k), v); sync.localChanged(mkKey(k)); },
};
let watch = store.get('watch', DEFAULT_WATCH);
const inWatch = (c) => watch.includes(c);
function toggleWatch(c) { watch = inWatch(c) ? watch.filter((x) => x !== c) : [...watch, c]; store.set('watch', watch); renderSide(); }

// ---------------- 工具 ----------------
// 在個股頁之間切換（換分頁或換另一檔）不留瀏覽紀錄：「返回」直接回到最早點進個股之前的頁面
let replacing = false;
const go = (h) => {
  if (/^#\/stock\//.test(location.hash) && /^#\/stock\//.test(h) && h !== location.hash) { replacing = true; location.replace(h); }
  else location.hash = h;
};
const errorBox = (e) => `<div class="card error">讀取失敗：${esc(e.message || e)}</div>`;
const mkTag = (m) => (m === 'us' ? '<span class="tag us">美股</span>' : m === 'tpex' ? '<span class="tag otc">上櫃</span>' : '<span class="tag">上市</span>');
const pctTxt = (v) => (v == null ? '-' : fmtSigned(v, (x) => x.toFixed(2)) + '%');
const segHTML = (id, items, on) => `<div class="seg" id="${id}">${items.map(([k, v]) => `<button data-k="${k}" class="${k === on ? 'on' : ''}">${v}</button>`).join('')}</div>`;
function onSeg(id, fn) {
  $('#' + id).addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    $('#' + id + ' .on')?.classList.remove('on'); b.classList.add('on'); fn(b.dataset.k);
  });
}
async function quotes() { return load('quotes.json'); }

// ---------------- 搜尋 ----------------
function setupSearch() {
  const input = $('#search'), box = $('#suggest');
  let items = [], sel = -1;
  const close = () => { box.hidden = true; sel = -1; };
  const show = () => {
    box.innerHTML = items.length ? items.map((s, i) => `<div class="sug ${i === sel ? 'sel' : ''}" data-code="${esc(s.code)}"><b>${esc(s.code)}</b> ${esc(s.name)} ${mkTag(s.market)}<small class="muted">${esc(s.industry)}</small></div>`).join('')
      : '<div class="sug muted">查無結果</div>';
    box.hidden = false;
  };
  input.addEventListener('input', async () => {
    const q = input.value.trim().toUpperCase();
    if (!q) return close();
    const { data } = await quotes().catch(() => ({ data: {} }));
    items = Object.entries(data).filter(([c, v]) => c.startsWith(q) || v[0].toUpperCase().includes(q))
      .sort((a, b) => (b[0].startsWith(q) - a[0].startsWith(q)) || a[0].length - b[0].length || a[0].localeCompare(b[0]))
      .slice(0, 12).map(([code, v]) => ({ code, name: v[0], market: v[1], industry: v[2] }));
    sel = -1; show();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); show(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); show(); e.preventDefault(); }
    else if (e.key === 'Enter') { const c = items[Math.max(sel, 0)]?.code; if (c) { go('#/stock/' + c); input.value = ''; close(); input.blur(); } }
    else if (e.key === 'Escape') close();
  });
  box.addEventListener('mousedown', (e) => { const el = e.target.closest('[data-code]'); if (el) { go('#/stock/' + el.dataset.code); input.value = ''; close(); } });
  input.addEventListener('blur', () => setTimeout(close, 150));
}

// ---------------- 側欄自選 ----------------
async function renderSide() {
  const el = $('#side-watch');
  const { data } = await quotes().catch(() => ({ data: {} }));
  const cur = location.hash.split('/')[2];
  // 和自選頁用同一個排序方式
  const sst = store.get('watchSort', { k: 'manual', dir: 1 });
  let sig = {}, ev = null;
  if (sst.k === 'sig') { const ss = await Promise.all(watch.map((c) => loadStock(c).catch(() => null))); watch.forEach((c, i) => { if (ss[i]) sig[c] = watchSignals(ss[i]); }); }
  if (sst.k === 'ev') ev = await load('events.json').catch(() => null);
  const get = (c, k) => { const d = data[c]; if (k === 'group') return groupOf(d); if (k === 'code') return c; if (k === 'sig') return Object.keys(sig[c] || {}).length; if (k === 'ev') return upcoming(ev, c)?.[0] ?? null; if (!d) return null; return { pct: d[5], chg: d[4], close: d[3], amt: d[7] }[k]; };
  const codes = sortCodes(watch, sst, get, watch, store.get('watchGroups', []));
  el.innerHTML = watch.length ? codes.map((c) => {
    const d = data[c] || [];
    return `<a class="wrow ${c === cur ? 'active' : ''}" href="#/stock/${c}"><div><b>${esc(d[0] || c)}</b><small>${c}</small></div>
      <div class="r"><b class="${cls(d[4])}">${fmtPrice(d[3])}</b><small class="${cls(d[4])}">${pctTxt(d[5])}</small></div></a>`;
  }).join('') : '<div class="muted pad">個股頁點 ☆ 加入自選</div>';
}

// ---------------- 大盤 ----------------
const RANKS = {
  gainers: ['漲幅', '成交量(張)'], losers: ['跌幅', '成交量(張)'], volume: ['成交量', '成交量(張)'], amount: ['成交值', '成交值(億)'],
  foreign_buy: ['外資買超', '買賣超(張)'], foreign_sell: ['外資賣超', '買賣超(張)'], trust_buy: ['投信買超', '買賣超(張)'], trust_sell: ['投信賣超', '買賣超(張)'],
  daytrade: ['當沖率', '當沖率%'], qfii_up: ['外資持股增', '5日增(百分點)'],
  big_buy: ['上週大戶買超', '千張大戶比例週增(百分點)'], big_sell: ['上週大戶賣超', '千張大戶比例週增(百分點)'],
};

function rankTable(rows, valLabel, signed) {
  const hv = (x, y, f, unit = '') => `<b>${x == null ? '-' : f(x) + unit}</b>${y == null ? '' : `<small class="${cls(y)}">${fmtSigned(y, f)}</small>`}`;
  return `<div class="scroll"><table class="tbl rank rtbl"><thead><tr><th class="rn">#</th><th>股票</th><th>收盤<small>漲跌%</small></th><th>${valLabel}</th>${isUS ? '' : '<th>股東人數<small>週增減</small></th><th>50張以下<small>週增減</small></th>'}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr data-code="${esc(r[0])}"><td class="muted rn">${i + 1}</td><td><b>${esc(r[1])}</b><small class="muted">${esc(r[0])}</small></td>
      <td class="${cls(r[3])}"><b>${fmtPrice(r[2])}</b><small>${pctTxt(r[3])}</small></td>
      <td class="${signed ? cls(r[4]) : ''}">${signed ? fmtSigned(r[4], (v) => (Number.isInteger(v) ? fmtVol(v) : v.toFixed(2))) : r[4] == null ? '-' : Number.isInteger(r[4]) ? fmtVol(r[4]) : fmtNum(r[4], 2)}</td>
      ${isUS ? '' : `<td>${hv(r[5], r[6], fmtVol)}</td><td>${hv(r[7], r[8], (v) => v.toFixed(2), '%')}</td>`}</tr>`).join('')}</tbody></table></div>`;
}

// 美股大盤：以四檔指數 ETF 代表，加上漲跌家數、美國經濟數據與排行榜
const US_IDX = [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq 100'], ['DIA', '道瓊工業'], ['SOXX', '費城半導體']];
const US_RANKS = { gainers: ['漲幅', '成交量(千股)'], losers: ['跌幅', '成交量(千股)'], volume: ['成交量', '成交量(千股)'], amount: ['成交值', '成交值(億美元)'] };
// 族群表現（台股、美股共用）：篩選範圍、搜尋、排序，點選看成分股
function mountSectors(mk) {
  // 篩選：範圍（細分族群／主族群，預設細分）、搜尋、排序；預設只顯示兩端，可展開全部
  const ALL_SECS = mk.tag_sectors || [];
  const hasMain = ALL_SECS.some((x) => x.main === true) && ALL_SECS.some((x) => x.main === false); // 美股只有一層
  let secScope = hasMain ? (store.get('secScope', 'sub') === 'main' ? 'main' : 'sub') : 'all', secSort = store.get('secSort', 'pct'), secQ = '', secAll = false;
  const TOPN = 10;
  if (ALL_SECS.length) {
    $('#sec-tools').innerHTML = `${hasMain ? segHTML('sec-scope', [['sub', '細分族群'], ['main', '主族群']], secScope) : ''}
      ${segHTML('sec-sort', [['pct', '漲跌幅'], ['amt', '成交值'], ['n', '檔數']], secSort)}
      <input id="sec-q" type="search" class="sec-q" placeholder="${isUS ? '搜尋族群，例如 半導體、軟體' : '搜尋族群，例如 記憶、光通'}" autocomplete="off" aria-label="搜尋族群">`;
    if (hasMain) onSeg('sec-scope', (k) => { secScope = k; store.set('secScope', k); secAll = false; showSectors(); });
    onSeg('sec-sort', (k) => { secSort = k; store.set('secSort', k); secAll = false; showSectors(); });
    $('#sec-q').addEventListener('input', (e) => { secQ = e.target.value.trim(); showSectors(); });
  }
  const showSectors = () => {
    const q = secQ.toLowerCase();
    const pool = ALL_SECS.filter((x) => (secScope === 'all' || (secScope === 'main' ? x.main : !x.main)) && (!q || x.name.toLowerCase().includes(q)));
    const key = { pct: (x) => x.pct, amt: (x) => x.amt, n: (x) => x.n }[secSort];
    const secs = [...pool].sort((a, b) => key(b) - key(a) || b.pct - a.pct);
    const maxAbs = Math.max(...pool.map((x) => Math.abs(x.pct)), 0.01);
    // 條列：族群（檔數）｜以 0 為中心的漲跌幅長條｜漲跌幅｜漲／平／跌家數比例條｜成交值
    const row = (x) => {
      const w = (Math.min(Math.abs(x.pct), maxAbs) / maxAbs) * 100, flat = x.n - x.up - x.down;
      return `<button class="sl" data-sec="${esc(x.name)}">
        <span class="sl-n"><b>${esc(x.name)}</b><small class="muted">${x.n} 檔</small></span>
        <span class="ir2-bar sl-bar"><span class="neg">${x.pct < 0 ? `<i style="width:${w}%"></i>` : ''}</span><span class="pos">${x.pct > 0 ? `<i style="width:${w}%"></i>` : ''}</span></span>
        <b class="sl-p ${cls(x.pct)}">${pctTxt(x.pct)}</b>
        <span class="sl-br" title="上漲 ${x.up}・平盤 ${flat}・下跌 ${x.down}"><span class="t-br"><i class="u" style="flex:${x.up}"></i><i class="f" style="flex:${flat}"></i><i class="d" style="flex:${x.down}"></i></span>
          <small><span class="up">▲${x.up}</span> <span class="down">▼${x.down}</span></small></span>
        <span class="sl-a">${fmtNum(x.amt, 0)}<small class="muted"> ${U.yi}</small></span></button>`;
    };
    const head = '<div class="sl sl-h"><span>族群</span><span></span><span>漲跌幅</span><span>漲跌家數</span><span>成交值</span></div>';
    const col = (title, g) => `<div class="slcol">${title ? `<h4 class="sl-t${title === '&nbsp;' ? ' blank' : ''}">${title}</h4>` : ''}${head}${g.map(row).join('') || '<div class="muted pad-s">沒有符合的族群</div>'}</div>`;
    let cols;
    if (!ALL_SECS.length) cols = null;
    else if (q || secAll || secs.length <= TOPN * 2) {
      const half = Math.ceil(secs.length / 2);
      const lbl = q ? `搜尋「${esc(secQ)}」：${secs.length} 個` : `全部 ${secs.length} 個`;
      cols = secs.length ? [col(lbl, secs.slice(0, half)), half < secs.length ? col('&nbsp;', secs.slice(half)) : ''] : [col(lbl, [])];
    } else if (secSort === 'pct') {
      cols = [col('<span class="up">漲幅前 10</span>', secs.slice(0, TOPN)), col('<span class="down">跌幅前 10</span>', secs.slice(-TOPN).reverse())];
    } else {
      const nm = secSort === 'amt' ? '成交值' : '檔數';
      cols = [col(`${nm}前 20`, secs.slice(0, TOPN)), col('&nbsp;', secs.slice(TOPN, TOPN * 2))];
    }
    const more = ALL_SECS.length && !q && secs.length > TOPN * 2
      ? `<button class="btn ghost sec-more" id="sec-more">${secAll ? '收合，只看前 10' : `顯示全部（共 ${secs.length} 個）`}</button>` : '';
    $('#sectors').innerHTML = cols ? `<div class="slist">${cols.join('')}</div>${more}` : '<div class="muted pad">尚無族群資料（每週更新一次）</div>';
    $('#sec-more')?.addEventListener('click', () => { secAll = !secAll; showSectors(); });
    $('#sector-detail').innerHTML = '';
  };
  const showDetail = async (name) => {
    const { data } = await quotes();
    const rows = Object.entries(data).filter(([, v]) => (v[8] || []).includes(name))
      .sort((a, z) => z[1][5] - a[1][5]).slice(0, 60).map(([c, v]) => [c, v[0], v[3], v[5], Math.round(v[7] / 1e6) / 100]);
    $('#sector-detail').innerHTML = `<h4>${esc(name)} 成分股（${rows.length}）</h4>` + rankTable(rows, `成交值(${U.yi})`);
    $('#sector-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  showSectors();
  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sec]');
    if (b) { $('#sectors .on')?.classList.remove('on'); $(`#sectors [data-sec="${CSS.escape(b.dataset.sec)}"]`)?.classList.add('on'); showDetail(b.dataset.sec); }
  });
  $('#sector-detail').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code); });
}

async function renderMarketUS() {
  const IDX_PANES = [['macd', 'MACD'], ['kd', 'KD'], ['rsi', 'RSI'], ['bias', '乖離率']];
  let paneMode = store.get('idxPane', 'macd');
  if (!IDX_PANES.some(([k]) => k === paneMode)) paneMode = 'macd';
  view.innerHTML = `
    <section class="grid4" id="idx-cards">${US_IDX.map(() => '<div class="card idx skeleton"></div>').join('')}</section>
    <section class="card chart-card">
      <div class="toolbar"><b class="ix-name" id="ix-name">S&amp;P 500</b>${segHTML('idx-period', [['D', '日'], ['W', '週'], ['M', '月']], 'D')}
        ${maButtons(getParams(store), store.get('ixMaOn', [0, 1, 2, 3]), 'ix-ma')}<button class="btn ghost prm-btn" id="ix-prm" aria-label="技術指標參數">⚙ 參數</button></div>
      <div class="legend" id="ix-legend"></div><div class="chart chart-idx" id="ix-chart"></div>
      <div class="pane-h"><select id="ix-pane" aria-label="大盤技術指標">${IDX_PANES.map(([k, v]) => `<option value="${k}" ${k === paneMode ? 'selected' : ''}>${v}</option>`).join('')}</select><div class="legend" id="ix-pl"></div></div>
      <div class="chart chart-sub" id="ix-pc"></div>
      <p class="muted pad-s">點上方卡片切換。以指數 ETF（SPY、QQQ、DIA、SOXX）的走勢代表大盤；費城半導體以追蹤半導體指數的 SOXX 代表。成交值單位：億美元。</p>
    </section>
    <section class="card"><div class="card-h"><h3>美國重大經濟數據（未來一週）</h3><small class="muted">台北時間</small></div><div id="us-cal"></div></section>
    <section class="card"><div class="card-h"><h3>族群表現</h3><small class="muted">依成交值加權漲跌幅，點選可看成分股</small></div>
      <p class="muted pad-s">族群依美國證管會（SEC）登記的產業代碼（SIC）歸類，ETF 另列一組；尚未取得產業代碼的股票不列入。</p>
      <div class="toolbar sec-tools" id="sec-tools"></div><div id="sectors"></div><div id="sector-detail"></div></section>
    <section class="card"><div class="card-h"><h3>排行榜</h3><small class="muted" id="rank-date"></small></div>
      <div class="chips wrap" id="rank-tabs">${Object.entries(US_RANKS).map(([k, v], i) => `<button data-k="${k}" class="${i ? '' : 'on'}">${v[0]}</button>`).join('')}</div>
      <div id="rank-list"></div><p class="muted pad-s">漲跌幅排行只列入成交量 100 萬股以上、股價 1 美元以上的普通股、ADR 與 ETF。</p></section>`;

  const chart = new KChart({ main: $('#ix-chart'), legend: $('#ix-legend'), volDiv: 1e8, volLabel: '億美元', params: getParams(store), maOn: store.get('ixMaOn', [0, 1, 2, 3]),
    panes: [{ el: $('#ix-pc'), legendEl: $('#ix-pl'), mode: paneMode }] });
  cleanup.push(() => chart.dispose());
  const loadIdx = async (i) => {
    const { rows } = await load(`index/${i}.json`);
    chart.setRows(rows.map((x, j) => ({ date: x[0], open: x[1], high: x[2], low: x[3], close: x[4], change: j ? x[4] - rows[j - 1][4] : 0, volume: x[5] || 0 })));
  };
  let curIdx = 'SPY';
  loadIdx(curIdx).catch((e) => { $('#ix-legend').innerHTML = errorBox(e); });
  $('#idx-cards').addEventListener('click', (e) => {
    const c = e.target.closest('[data-ix]'); if (!c || c.dataset.ix === curIdx) return;
    curIdx = c.dataset.ix;
    $('#idx-cards .sel')?.classList.remove('sel'); c.classList.add('sel');
    $('#ix-name').textContent = US_IDX.find(([k]) => k === curIdx)[1];
    loadIdx(curIdx).catch(() => {});
  });
  onSeg('idx-period', (p) => chart.setPeriod(p));
  $('#ix-pane').addEventListener('change', (e) => { store.set('idxPane', e.target.value); chart.setPaneMode(0, e.target.value); });
  $('#ix-ma').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    b.classList.toggle('on'); b.dataset.b ? chart.toggleBoll() : store.set('ixMaOn', chart.toggleMA(+b.dataset.i));
  });
  $('#ix-prm').onclick = () => openParams(store, (p) => { chart.setParams(p); relabelMA('#ix-ma', p); });
  loadTW('events.json').then((ev) => { $('#us-cal').innerHTML = usCalendarHTML(ev); }).catch(() => { $('#us-cal').innerHTML = '<div class="muted pad">尚無資料</div>'; });

  let mk;
  try { mk = await load('market.json'); } catch (e) { $('#idx-cards').innerHTML = ''; $('#rank-list').innerHTML = errorBox(e); return; }
  $('#idx-cards').innerHTML = US_IDX.map(([k, n]) => {
    const d = mk.indices?.[k];
    if (!d) return `<div class="card idx muted">${n}：尚無資料</div>`;
    return `<button class="card idx pick${k === curIdx ? ' sel' : ''}" data-ix="${k}" aria-label="顯示 ${n} 走勢圖"><div class="muted">${n} <small>${k}・${esc(md(d.date))}</small></div>
      <div class="big ${cls(d.change)}">${fmtNum(d.close, 2)}</div><div class="${cls(d.change)}">${fmtSigned(d.change, (v) => fmtNum(v, 2))}　${pctTxt(d.change_pct)}</div>
      <div class="kv"><span>開 ${fmtNum(d.open, 2)}</span><span>高 ${fmtNum(d.high, 2)}</span><span>低 ${fmtNum(d.low, 2)}</span></div></button>`;
  }).join('');
  mountSectors(mk);
  const showRank = (k) => {
    $('#rank-date').textContent = ymd(mk.date);
    $('#rank-list').innerHTML = mk.ranks?.[k]?.length ? rankTable(mk.ranks[k], US_RANKS[k][1]) : '<div class="muted pad">尚無資料</div>';
  };
  showRank('gainers');
  onSeg('rank-tabs', showRank);
  $('#rank-list').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code); });
}

async function renderMarket() {
  if (isUS) return renderMarketUS();
  const IDX_PANES = [['macd', 'MACD'], ['kd', 'KD'], ['rsi', 'RSI'], ['bias', '乖離率'], ['mkt_margin', '融資餘額'], ['mkt_fi', '外資買賣超'], ['mkt_it', '投信買賣超']];
  let paneMode = store.get('idxPane', 'macd');
  if (!IDX_PANES.some(([k]) => k === paneMode)) paneMode = 'macd';
  const techOpts = IDX_PANES.map(([k, v]) => `<option value="${k}" ${k === paneMode ? 'selected' : ''}>${v}</option>`).join('');
  view.innerHTML = `
    <section id="alerts" class="alerts"></section>
    <section class="grid2" id="idx-cards"><div class="card idx skeleton"></div><div class="card idx skeleton"></div></section>
    <section class="card chart-card">
      <div class="toolbar">${segHTML('idx-seg', [['TAIEX', '加權指數'], ['TPEX', '櫃買指數']], 'TAIEX')}${segHTML('idx-period', [['D', '日'], ['W', '週'], ['M', '月']], 'D')}
        ${maButtons(getParams(store), store.get('ixMaOn', [0, 1, 2, 3]), 'ix-ma')}<button class="btn ghost prm-btn" id="ix-prm" aria-label="技術指標參數">⚙ 參數</button></div>
      <div class="legend" id="ix-legend"></div><div class="chart chart-idx" id="ix-chart"></div>
      <div class="pane-h"><select id="ix-pane" aria-label="大盤技術指標">${techOpts}</select><div class="legend" id="ix-pl"></div></div>
      <div class="chart chart-sub" id="ix-pc"></div>
      <div class="kv mt" id="mk-stats"></div>
    </section>
    <section class="grid2">
      <div class="card"><div class="card-h"><h3>三大法人買賣金額</h3><small class="muted" id="totals-date"></small></div><div id="totals"></div></div>
      <div class="card"><div class="card-h"><h3>漲跌停家數</h3><small class="muted" id="lim-date"></small></div><div id="limits"></div></div>
    </section>
    <section class="card"><div class="card-h"><h3>美國重大經濟數據（未來一週）</h3><small class="muted">台北時間</small></div><div id="us-cal"></div></section>
    <section class="card"><div class="card-h"><h3>族群漲跌 Top 3</h3>${segHTML('sp-seg', [['d', '日'], ['w', '週'], ['m', '月']], 'd')}</div>
      <div class="grid2 inner"><div><h4 class="up">漲幅 Top 3</h4><div id="sector-top"></div></div><div><h4 class="down">跌幅 Top 3</h4><div id="sector-bottom"></div></div></div>
      <p class="muted pad-s" id="sp-note"></p></section>
    <section class="card"><div class="card-h"><h3>族群表現</h3><small class="muted">依成交值加權漲跌幅，點選可看成分股</small></div>
      <p class="muted pad-s">族群依櫃買中心產業價值鏈資訊平台細分，一檔股票可屬於多個族群；平台未收錄的股票以交易所產業別歸類。</p>
      <div class="toolbar sec-tools" id="sec-tools"></div><div id="sectors"></div><div id="sector-detail"></div></section>
    <section class="card"><div class="card-h"><h3>排行榜</h3><small class="muted" id="rank-date"></small></div>
      <div class="chips wrap" id="rank-tabs">${Object.entries(RANKS).map(([k, v], i) => `<button data-k="${k}" class="${i ? '' : 'on'}">${v[0]}</button>`).join('')}</div>
      <div id="rank-list"></div></section>`;

  const chart = new KChart({ main: $('#ix-chart'), legend: $('#ix-legend'), volDiv: 1e8, volLabel: '億', params: getParams(store), maOn: store.get('ixMaOn', [0, 1, 2, 3]),
    panes: [{ el: $('#ix-pc'), legendEl: $('#ix-pl'), mode: paneMode }] });
  cleanup.push(() => chart.dispose());
  const loadIdx = async (i) => {
    const { rows } = await load(`index/${i}.json`);
    chart.setRows(rows.map((x, j) => ({ date: x[0], open: x[1], high: x[2], low: x[3], close: x[4], change: j ? x[4] - rows[j - 1][4] : 0, volume: x[5] || 0,
      mbal: x[6] ?? null, fi: x[7] ?? null, it: x[8] ?? null })));
  };
  loadIdx('TAIEX').catch(() => {});
  onSeg('idx-seg', loadIdx);
  onSeg('idx-period', (p) => chart.setPeriod(p));
  $('#ix-pane').addEventListener('change', (e) => { store.set('idxPane', e.target.value); chart.setPaneMode(0, e.target.value); });
  $('#ix-ma').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    b.classList.toggle('on'); b.dataset.b ? chart.toggleBoll() : store.set('ixMaOn', chart.toggleMA(+b.dataset.i));
  });
  $('#ix-prm').onclick = () => openParams(store, (p) => { chart.setParams(p); relabelMA('#ix-ma', p); });

  computeAlerts().then(({ alerts, ev }) => {
    $('#alerts').innerHTML = alerts.map(alertHTML).join('');
    $('#us-cal').innerHTML = usCalendarHTML(ev);
  });

  let mk;
  try { mk = await load('market.json'); } catch (e) { $('#rank-list').innerHTML = errorBox(e); return; }
  renderLimits(mk);
  $('#idx-cards').innerHTML = ['TAIEX', 'TPEX'].map((k) => {
    const d = mk.indices?.[k];
    if (!d) return '<div class="card idx muted">尚無資料</div>';
    return `<div class="card idx"><div class="muted">${k === 'TAIEX' ? '加權指數' : '櫃買指數'} <small>${esc(ymd(d.date))}</small></div>
      <div class="big ${cls(d.change)}">${fmtNum(d.close, 2)}</div><div class="${cls(d.change)}">${fmtSigned(d.change, (v) => fmtNum(v, 2))}　${pctTxt(d.change_pct)}</div>
      <div class="kv"><span>開 ${fmtNum(d.open, 2)}</span><span>高 ${fmtNum(d.high, 2)}</span><span>低 ${fmtNum(d.low, 2)}</span></div></div>`;
  }).join('');
  const m = mk.market || {};
  $('#mk-stats').innerHTML = `${m.amount ? `<span>上市成交值 <b>${fmtYi(m.amount, 0)}</b> 億</span>` : ''}
    ${m.dt_ratio_twse != null ? `<span>上市當沖比重 <b>${m.dt_ratio_twse}%</b></span>` : ''}${m.dt_ratio_tpex != null ? `<span>上櫃當沖比重 <b>${m.dt_ratio_tpex}%</b></span>` : ''}`;
  $('#totals-date').textContent = ymd(mk.inst_date);
  const SHORT = { '外資及陸資(不含外資自營商)': '外資', '外資自營商': '外資自營商', '自營商(自行買賣)': '自營商（自行）', '自營商(避險)': '自營商（避險）', '投信': '投信', '合計': '合計' };
  // 三大法人：上方是合計（大字＋買超／賣超），下面每個法人一列，中間是以 0 為中心的左右長條（左＝賣超、右＝買超）
  const IT = mk.inst_totals || [];
  const tot = IT.find((r) => r.name === '合計');
  const ORD = ['外資及陸資(不含外資自營商)', '投信', '自營商(自行買賣)', '自營商(避險)', '外資自營商'];
  const parts = IT.filter((r) => r.name !== '合計').sort((x, y) => (ORD.indexOf(x.name) + 1 || 99) - (ORD.indexOf(y.name) + 1 || 99));
  const maxNet = Math.max(...parts.map((r) => Math.abs(r.net || 0)), 1);
  const bs = (r) => `買 ${fmtYi(r.buy, 1)}<i>／</i>賣 ${fmtYi(r.sell, 1)}`;
  $('#totals').innerHTML = IT.length ? `<div class="inst2">
      ${tot ? `<div class="inst-hero"><div><small class="muted">三大法人合計</small>
        <div class="hero-v"><b class="${cls(tot.net)}">${fmtSigned(tot.net, (v) => fmtYi(v, 1))}</b><span>億</span>
        <em class="pill ${tot.net >= 0 ? 'up-pill' : 'down-pill'}">${tot.net >= 0 ? '買超' : '賣超'}</em></div></div>
        <small class="muted hero-bs">${bs(tot)}</small></div>` : ''}
      ${parts.map((r) => { const w = (Math.abs(r.net || 0) / maxNet) * 100; return `<div class="ir2">
        <div class="ir2-n"><b>${esc(SHORT[r.name] || r.name)}</b><small class="muted">${bs(r)}</small></div>
        <div class="ir2-bar"><span class="neg">${r.net < 0 ? `<i style="width:${w}%"></i>` : ''}</span><span class="pos">${r.net > 0 ? `<i style="width:${w}%"></i>` : ''}</span></div>
        <b class="ir2-v ${cls(r.net)}">${fmtSigned(r.net, (v) => fmtYi(v, 1))}</b></div>`; }).join('')}
    </div><p class="muted pad-s">上市，單位：億元</p>` : '<div class="muted pad">尚無資料</div>';

  // 產業漲跌 Top 3
  let period = 'd';
  const perfOf = () => (mk.sector_perf?.tag || {})[period] || [];
  const t3 = (rows, key) => (rows.length ? `<div class="top3">${rows.map((r, i) => `<div class="t3"><span class="rank-n">${i + 1}</span>
      <div><button class="linkish" data-sec="${esc(r.name)}"><b>${esc(r.name)}</b></button> <b class="${cls(r.pct)}">${pctTxt(r.pct)}</b> <small class="muted">${r.n} 檔</small>
      <div class="lead">${(r[key] || r.leaders).map((l) => `<a href="#/stock/${esc(l[0])}">${esc(l[1])} <span class="${cls(l[2])}">${pctTxt(l[2])}</span></a>`).join('')}</div></div></div>`).join('')}</div>`
    : '<div class="muted pad">尚無資料</div>');
  const showTop = () => {
    const rows = perfOf();
    $('#sector-top').innerHTML = t3(rows.filter((r) => r.pct > 0).slice(0, 3), 'leaders');
    $('#sector-bottom').innerHTML = t3(rows.filter((r) => r.pct < 0).slice(-3).reverse(), 'laggards');
    $('#sp-note').textContent = `${{ d: '當日', w: '近 5 個交易日', m: '近 20 個交易日' }[period]}，依成交值加權平均漲跌幅（排除 ETF、成分股少於 3 檔的族群）`;
  };

  showTop(); mountSectors(mk);
  onSeg('sp-seg', (k) => { period = k; showTop(); });

  const showRank = (k) => {
    const signed = /^(foreign|trust|qfii|big)/.test(k);
    const ago = mk.big_week ? dayDiff(mk.big_week, tpeNow().date) : null;
    $('#rank-date').textContent = k.startsWith('big') ? `集保 ${ymd(mk.big_week)} 資料（${ago == null ? '' : ago === 0 ? '今天' : ago + ' 天前'}），與前一週比較` : `${ymd(signed ? mk.inst_date || mk.date : mk.date)}・股東人數與散戶比例為集保 ${ymd(mk.big_week)} 週資料`;
    $('#rank-list').innerHTML = mk.ranks[k]?.length ? rankTable(mk.ranks[k], RANKS[k][1], signed) : '<div class="muted pad">尚無資料（需累積兩週以上的集保資料）</div>';
  };
  showRank('gainers');
  onSeg('rank-tabs', showRank);
  $('#rank-list').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code); });
}

// ---------------- 大盤提示 ----------------
function tpeNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` };
}
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dayDiff = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
const WD = '日一二三四五六';
const wd = (d) => WD[new Date(d + 'T00:00:00Z').getUTCDay()];

function belowMA20(rows) {
  const c = rows.map((r) => r[4]);
  const m = sma(c, 20);
  let n = 0;
  for (let i = c.length - 1; i >= 0 && m[i] != null && c[i] < m[i]; i--) n++;
  return { n, close: c.at(-1), ma: m.at(-1) };
}

async function computeAlerts() {
  const [ev, tx, ox] = await Promise.all([load('events.json').catch(() => null), load('index/TAIEX.json').catch(() => null), load('index/TPEX.json').catch(() => null)]);
  const { date: today, time: now } = tpeNow();
  const end = addDays(today, 7);
  const alerts = [];
  if (ev) {
    const us = (ev.us || []).filter((e) => e.date >= now && e.date.slice(0, 10) <= end);
    const fomc = (ev.fomc || []).filter((f) => f.date >= today && f.date <= end);
    if (us.length || fomc.length) {
      alerts.push({ level: 'warn', key: 'us', title: `未來一週有 ${us.length + fomc.length} 項美國重大經濟數據`,
        body: [...fomc.map((f) => `${md(f.date)}（${wd(f.date)}）${f.title}（台北時間隔日凌晨公布）`), ...us.map((e) => `${md(e.date)}（${wd(e.date.slice(0, 10))}）${e.title}`)].slice(0, 6) });
    }
    const s = (ev.settlement || []).find((d) => d >= today);
    if (s) {
      const left = dayDiff(today, s);
      if (left <= 7) {
        alerts.push({ level: left === 0 ? 'danger' : 'warn', key: 'settle', title: left === 0 ? `今日台指期結算（${md(s)}）` : `台指期 ${md(s)}（${wd(s)}）結算，倒數 ${left} 天`,
          body: ['結算週前後大盤波動可能放大，留意權值股與期現貨價差'] });
      }
    }
  }
  for (const [name, data] of [['加權指數', tx], ['櫃買指數', ox]]) {
    if (!data?.rows?.length) continue;
    const b = belowMA20(data.rows);
    if (b.n >= 2) alerts.push({ level: 'danger', key: 'ma20' + name, title: `${name}連續 ${b.n} 日收在 20 日均線（月線）之下`,
      body: [`最新收盤 ${fmtNum(b.close, 2)}，20 日均線 ${fmtNum(b.ma, 2)}，尚未站回`] });
  }
  return { alerts, ev, today };
}

const alertHTML = (a) => `<div class="alert ${a.level}"><b>${esc(a.title)}</b>${a.body?.length ? `<ul>${a.body.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;

function usCalendarHTML(ev) {
  if (!ev) return '<div class="muted pad">尚無資料</div>';
  const { date: today, time: now } = tpeNow();
  const end = addDays(today, 7);
  const rows = [...(ev.fomc || []).filter((f) => f.date >= today && f.date <= end).map((f) => ({ date: f.date + ' 隔日凌晨', title: f.title, detail: f.detail || '' })),
    ...(ev.us || []).filter((e) => e.date >= addDays(today, 0) && e.date.slice(0, 10) <= end)].sort((a, b) => (a.date > b.date ? 1 : -1));
  const next = (ev.fomc || [])[0];
  return (rows.length ? `<div class="scroll"><table class="tbl us"><thead><tr><th>日期時間</th><th>項目</th><th>預測／前值</th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="${r.date < now ? 'past' : ''}"><td>${esc(md(r.date))}（${wd(r.date.slice(0, 10))}）</td><td><b>${esc(r.title)}</b></td><td class="muted">${esc(r.detail)}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="muted pad">未來一週沒有高影響力的美國經濟數據</div>')
    + `<p class="muted pad-s">資料來源：ForexFactory 公開行事曆（高影響力項目）、聯準會官網。週五晚間後通常只看得到本週剩餘項目，週日晚間會更新新一週。${next ? `下次 FOMC 決議：${esc(ymd(next.date))}` : ''}</p>`;
}

function renderLimits(mk) {
  const L = mk.limits;
  $('#lim-date').textContent = ymd(mk.date);
  if (!L) { $('#limits').innerHTML = '<div class="muted pad">尚無資料</div>'; return; }
  const inds = (arr, c) => [...arr].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, k]) => `<span class="ichip ${c}">${esc(n)} <b>${k}</b></span>`).join('') || '<span class="muted">無</span>';
  $('#limits').innerHTML = `<div class="lim-n"><div><small>漲停</small><b class="up">${L.up.length}</b></div><div><small>跌停</small><b class="down">${L.down.length}</b></div></div>
    <h4>漲停族群</h4><div class="ichips">${inds(L.up_by_ind, 'up')}</div>
    <h4>跌停族群</h4><div class="ichips">${inds(L.down_by_ind, 'down')}</div>
    <details class="mt"><summary>查看漲跌停個股</summary>${rankTable([...L.up, ...L.down].map((x) => [x[0], x[1], x[3], x[4], x[2]]), '族群')}</details>
    <p class="muted pad-s">依前一日收盤與升降單位推算漲跌停價，收盤等於漲跌停價即列入。</p>`;
  $('#limits').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code); });
}

async function popupAlerts() {
  const { alerts, today } = await computeAlerts();
  if (!alerts.length) return;
  const sig = today + '|' + alerts.map((a) => a.title).join('|');
  if (store.get('alertSeen', '') === sig) return;
  const box = document.createElement('div');
  box.className = 'modal';
  box.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-label="今日市場提示"><div class="card-h"><h3>今日市場提示</h3><small class="muted">${today}</small></div>
    ${alerts.map(alertHTML).join('')}<div class="modal-act"><button class="btn" id="m-later">稍後再看</button><button class="btn primary" id="m-ok">知道了，今天不再提醒</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  $('#m-later').onclick = close;
  $('#m-ok').onclick = () => { store.set('alertSeen', sig); close(); };
}

// ---------------- 個股 ----------------
// 美股只有收盤資料：只開技術分析
const STOCK_TABS = [['tech', '技術分析'], ['chips', isUS ? '籌碼' : '籌碼分析'], ['fund', '基本面'], ['events', '重大訊息']];

async function renderStock(code, tab = 'tech') {
  code = (code || '').toUpperCase();
  view.innerHTML = `<section class="card quote" id="quote"><div class="skeleton" style="height:120px"></div></section>
    ${STOCK_TABS.length > 1 ? `<nav class="tabs">${STOCK_TABS.map(([k, v]) => `<a href="#/stock/${code}/${k}" class="${k === tab ? 'on' : ''}">${v}</a>`).join('')}</nav>` : ''}
    <div id="stock-body"></div>`;
  let s;
  try { s = await loadStock(code); } catch (e) { view.innerHTML = errorBox(e); return; }
  renderQuote(s);
  renderSide();
  holdLine(s);
  const evP = load('events.json').catch(() => null);
  s._evP = evP;
  evP.then((ev) => {
    const next = upcoming(ev, code);
    // 頁首顯示最近一筆，點了切到「重大訊息」分頁
    if (next && $('#next-ev')) $('#next-ev').innerHTML = `<a href="#/stock/${code}/events">${evBadge(next)}</a>`;
  });
  const body = $('#stock-body');
  if (isUS && tab !== 'tech') {
    body.innerHTML = '<section class="card"><div class="skeleton" style="height:160px"></div></section>';
    const ex = await load(`extra/${code.replace('/', '_')}.json`).catch(() => null);
    const reg = (f) => cleanup.push(f);
    if (tab === 'chips') renderChipsUS(s, body, ex, reg);
    else if (tab === 'fund') renderFundUS(s, body, ex, reg);
    else renderEventsUS(s, body, ex);
    return;
  }
  if (tab === 'chips') renderChips(s, body);
  else if (tab === 'fund') renderFund(s, body);
  else if (tab === 'events') {
    body.innerHTML = `<section class="card"><div class="card-h"><h3>重大訊息日程</h3><small class="muted">除權息、法說會、股東會、創新高、可轉債／海外籌資／公司債／現金增資</small></div><div id="stock-ev"><div class="muted pad">載入中…</div></div></section>`;
    const ev = await evP;
    $('#stock-ev').innerHTML = eventsHTML(ev, { [code]: newHighs(s) }, { [code]: [s.info.name] }, [code], { general: false, empty: '近期沒有這檔股票的重大日程' });
  } else renderTech(s, body);
}

const EXCH = { XNAS: 'Nasdaq', XNYS: 'NYSE', ARCX: 'NYSE Arca', BATS: 'Cboe BZX', XASE: 'NYSE American', IEXG: 'IEX' };
function renderQuote(s) {
  const R = s._rows, a = R.at(-1) || {}, info = s.info;
  const prev = a.close - (a.change || 0);
  const ma60 = R.length >= 60 ? sma(R.map((r) => r.close), 60).at(-1) : null;
  const cap = info.issued_shares ? (a.close * info.issued_shares) / 1e8 : null;
  const cell = (k, v, c = '') => `<div><small>${k}</small><b class="${c}">${v}</b></div>`;
  const yr = R.slice(-250), hi52 = yr.length ? Math.max(...yr.map((r) => r.high)) : null, lo52 = yr.length ? Math.min(...yr.map((r) => r.low)) : null;
  const grid = isUS
    ? `${cell('開盤', fmtPrice(a.open))}${cell('最高', fmtPrice(a.high), 'up')}${cell('最低', fmtPrice(a.low), 'down')}${cell('昨收', fmtPrice(prev))}
      ${cell('成交量', fmtVol(a.volume) + ' 千股')}${cell('成交值', a.amount ? fmtYi(a.amount) + ' 億美元' : '-')}${cell('振幅', prev ? (((a.high - a.low) / prev) * 100).toFixed(2) + '%' : '-')}
      ${cell('離季線', ma60 ? pctTxt(((a.close - ma60) / ma60) * 100) : '-', ma60 ? cls(a.close - ma60) : '')}
      ${cell('52 週最高', fmtPrice(hi52))}${cell('52 週最低', fmtPrice(lo52))}${cell('離 52 週高點', hi52 ? pctTxt(((a.close - hi52) / hi52) * 100) : '-')}${cell('交易所', esc(EXCH[info.exch] || info.exch || '-'))}`
    : null;
  $('#quote').innerHTML = `
    <button class="back" id="back" aria-label="回上一頁">← 返回</button>
    <div class="q-head"><div>
      <h2>${esc(info.name)} <small class="muted">${esc(info.code)}</small> ${mkTag(info.market)} ${info.industry ? `<span class="tag ind">${esc(info.industry)}</span>` : ''}</h2>
      ${info.tags?.length ? `<div class="tags">${info.tags.map((t) => `<a class="ttag" href="#/tag/${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</div>` : ''}
      <div class="q-price"><span class="big ${cls(a.change)}">${fmtPrice(a.close)}</span>
        <span class="${cls(a.change)}">${a.change > 0 ? '▲' : a.change < 0 ? '▼' : ''} ${fmtNum(Math.abs(a.change ?? 0))}　${pctTxt(prev ? (a.change / prev) * 100 : null)}</span></div>
      <small class="muted">收盤 ${esc(ymd(a.date))}</small> <span id="next-ev"></span></div>
      <button class="star ${inWatch(info.code) ? 'on' : ''}" id="star" aria-label="加入自選">${inWatch(info.code) ? '★' : '☆'}</button></div>
    <div class="q-grid">${grid ?? `
      ${cell('開盤', fmtPrice(a.open))}${cell('最高', fmtPrice(a.high), 'up')}${cell('最低', fmtPrice(a.low), 'down')}${cell('昨收', fmtPrice(prev))}
      ${cell('成交量', fmtVol(a.volume) + ' 張')}${cell('成交值', a.amount ? fmtYi(a.amount) + ' 億' : '-')}${cell('振幅', prev ? (((a.high - a.low) / prev) * 100).toFixed(2) + '%' : '-')}
      ${cell('離季線', ma60 ? pctTxt(((a.close - ma60) / ma60) * 100) : '-', ma60 ? cls(a.close - ma60) : '')}
      ${cell('本益比', a.pe ? fmtNum(a.pe, 2) : '-')}${cell('殖利率', a.dy != null ? a.dy + '%' : '-')}${cell('股價淨值比', a.pb ? fmtNum(a.pb, 2) : '-')}
      ${cell('外資持股', a.qp != null ? a.qp + '%' : '-')}${cell('市值', cap ? fmtNum(cap, 0) + ' 億' : '-')}
      ${cell('融資餘額', a.mbal != null ? fmtVol(a.mbal) + ' 張' : '-')}${cell('券資比', a.mbal ? ((a.sbal / a.mbal) * 100).toFixed(2) + '%' : '-')}
      ${cell('當沖率', a.dtv != null && a.volume ? ((a.dtv / a.volume) * 100).toFixed(1) + '%' : '-')}`}
    </div>`;
  $('#star').onclick = () => { toggleWatch(info.code); renderQuote(s); };
  $('#back').onclick = goBack;
}

// 有庫存時在報價下方顯示持股損益
function holdLine(s) {
  const res = compute(activeList(store.get('pfTx', {})));
  const a = s._rows.at(-1) || {};
  const p = res.pos[s.info.code];
  if (!p || p.qty <= 0) return;
  const r = holdings({ pos: { [p.code]: p } }, () => ({ close: a.close, chg: a.change }), { ...DEFAULT_CFG, ...store.get('pfCfg', {}) })[0];
  const el = document.createElement('a');
  el.className = 'pf-mini'; el.href = '#/assets/hold';
  el.innerHTML = `<span class="muted">我的庫存</span> <b>${fmtVol(r.qty)} 股</b><span class="muted">均價</span> <b>${fmtNum(r.avg, 2)}</b><span class="muted">損益</span> <b class="${cls(Math.round(r.pnl))}">${r.pnl > 0 ? '+' : ''}${fmtVol(r.pnl)}（${r.pct > 0 ? '+' : ''}${r.pct.toFixed(2)}%）</b>`;
  $('#quote').appendChild(el);
}

// 參數改了之後更新均線按鈕上的週期
function relabelMA(sel, p) {
  document.querySelectorAll(`${sel} button[data-i]`).forEach((b) => (b.textContent = `${p.ma.type === 'ema' ? 'EMA' : 'MA'}${p.ma.n[+b.dataset.i]}`));
}

// ---- 技術分析 ----
function renderTech(s, body) {
  const n = store.get('paneCount', 2);
  // 美股沒有籌碼資料：副圖只能選技術指標，原本選籌碼的換成技術指標
  // 主圖底部已經有成交量，副圖不提供「成交量」；之前選了成交量的改成其他技術指標
  const modes = store.get('paneModes', ['fi', 'kd', 'margin']).slice(0, 3);
  for (let i = 0; i < 3; i++) {
    if (!modes[i] || (isUS && PANES[modes[i]]?.group !== '技術') || modes[i] === 'vol') modes[i] = ['kd', 'macd', 'rsi', 'bias'].find((k) => !modes.includes(k)) || 'kd';
  }
  const opts = Object.entries(PANES).filter(([k, v]) => k !== 'vol' && v.group !== '大盤' && (!isUS || v.group === '技術')).reduce((acc, [k, v]) => ((acc[v.group] ||= []).push([k, v.name]), acc), {});
  const select = (i) => `<select data-pane="${i}" aria-label="副圖${i + 1}指標">${Object.entries(opts).map(([g, list]) => `<optgroup label="${g}">${list.map(([k, v]) => `<option value="${k}" ${k === modes[i] ? 'selected' : ''}>${v}</option>`).join('')}</optgroup>`).join('')}</select>`;
  body.innerHTML = `<section class="card chart-card">
    <div class="toolbar">${segHTML('period', [['D', '日K'], ['W', '週K'], ['M', '月K']], 'D')}
      ${maButtons(getParams(store), store.get('maOn', [0, 1, 2, 3]), 'ma-tog')}<button class="btn ghost prm-btn" id="ma-prm" aria-label="技術指標參數">⚙ 參數</button>
      <button class="btn tog ${store.get('cyq', true) ? 'on' : ''}" id="cyq-tog" aria-pressed="${store.get('cyq', true)}">籌碼分布</button>
      <button class="btn tog ${store.get('atrOn', false) ? 'on' : ''}" id="atr-tog" aria-pressed="${store.get('atrOn', false)}" title="以 ATR（平均真實波幅）估算停損、停利價位與移動停損線">ATR 停損停利</button>
      <button class="btn tog ${store.get('evMarks', true) ? 'on' : ''}" id="ev-tog" aria-pressed="${store.get('evMarks', true)}" title="${isUS ? '在 K 線上標出配息、財報、增資發行、內部人買賣、預計賣股、解禁等重大訊息' : '在 K 線上標出除權息、法說會、股東會、籌資等重大訊息'}">重大訊息</button>
      <label class="muted small-l">副圖 ${segHTML('pane-n', [['1', '1'], ['2', '2'], ['3', '3']], String(n))}</label></div>
    <div class="legend" id="legend"></div><div class="legend cyq-info" id="cyq-info"></div><div class="chart chart-main" id="main-chart"></div>
    ${Array.from({ length: n }, (_, i) => `<div class="pane-h">${select(i)}<div class="legend" id="pl-${i}"></div></div><div class="chart chart-sub" id="pc-${i}"></div>`).join('')}
    <p class="muted pad-s">共 ${s._rows.length} 個交易日・拖曳或縮放主圖，副圖會跟著移動・${isUS ? '副圖可切換 KD、MACD、RSI、乖離率等技術指標（成交量在主圖底部）' : '副圖可切換外資、投信、融資、借券、大戶等籌碼指標'}</p>
    <p class="muted pad-s">籌碼分布：以每日成交量與換手率估算近一年各價位的持有成本（舊籌碼依換手率逐日衰減），紅色為獲利籌碼、藍色為套牢籌碼；移動十字線可看各日期當時的分布。屬估算值，僅供參考。</p></section>`;
  const chart = new KChart({ main: $('#main-chart'), legend: $('#legend'), cyqInfo: $('#cyq-info'), issued: s.info.issued_shares, volLabel: U.vol, params: getParams(store), maOn: store.get('maOn', [0, 1, 2, 3]),
    panes: Array.from({ length: n }, (_, i) => ({ el: $('#pc-' + i), legendEl: $('#pl-' + i), mode: modes[i] })) });
  cleanup.push(() => chart.dispose());
  chart.holding = s._weeks;
  chart.setRows(s._rows);
  chart.toggleCYQ(store.get('cyq', true));
  $('#cyq-tog').onclick = (e) => { const on = chart.toggleCYQ(); store.set('cyq', on); e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', on); };
  chart.toggleATR(store.get('atrOn', false));
  $('#atr-tog').onclick = (e) => { const on = chart.toggleATR(); store.set('atrOn', on); e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', on); };
  chart.setEvents(stockEventList(s));
  chart.toggleEvents(store.get('evMarks', true));
  (s._evP || Promise.resolve(null)).then((ev) => chart.setEvents(stockEventList(s, ev)));
  if ($('#ev-tog')) $('#ev-tog').onclick = (e) => { const on = chart.toggleEvents(); store.set('evMarks', on); e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', on); };
  onSeg('period', (p) => chart.setPeriod(p));
  onSeg('pane-n', (k) => { store.set('paneCount', +k); cleanup.forEach((f) => f()); cleanup = []; renderTech(s, body); });
  body.querySelectorAll('select[data-pane]').forEach((el) => el.addEventListener('change', () => {
    const i = +el.dataset.pane; modes[i] = el.value; store.set('paneModes', modes); chart.setPaneMode(i, el.value);
  }));
  $('#ma-tog').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    b.classList.toggle('on'); b.dataset.b ? chart.toggleBoll() : store.set('maOn', chart.toggleMA(+b.dataset.i));
  });
  $('#ma-prm').onclick = () => openParams(store, (p) => { chart.setParams(p); relabelMA('#ma-tog', p); });
}

// K 線上的重大訊息：個股歷史除權息＋個股檔案裡的歷史事件＋近期事件（events.json）
function stockEventList(s, ev) {
  const out = [], seen = new Set();
  const add = (date, kind, title, detail) => {
    const k = date + kind + title; if (!date || seen.has(k)) return; seen.add(k);
    out.push({ date, kind, title, detail: detail || '' });
  };
  for (const [d, cash, stk] of s.div || []) {
    const parts = [cash ? `現金 ${fmtNum(cash, 4).replace(/\.?0+$/, '')} ${U.cur}` : '', stk ? `股票 ${fmtNum(stk / 100, 4).replace(/\.?0+$/, '')} 元` : ''].filter(Boolean);
    add(d, 'exdiv', stk ? (cash ? '除權息' : '除權') : '除息', parts.join('、'));
  }
  for (const [d, f, t] of s.splits || []) add(d, 'split', t > f ? '股票分割' : '股票合併', `${+f} 股 → ${+t} 股`);
  const divDays = new Set((s.div || []).map((x) => x[0]));
  const more = [...(s.ev || []), ...(ev?.stocks?.[s.info.code] || [])];
  for (const e of more) if (!(e[1] === 'exdiv' && divDays.has(e[0]))) add(e[0], e[1], e[2], e[3]);
  return out.sort((a, b) => (a.date > b.date ? 1 : -1));
}

// ---- 籌碼分析 ----
function streak(R, f) {
  let n = 0; const sign = Math.sign(R.at(-1)?.[f] || 0);
  if (!sign) return { n: 0, sign: 0 };
  for (let i = R.length - 1; i >= 0 && Math.sign(R[i][f] || 0) === sign; i--) n++;
  return { n, sign };
}
const sumN = (R, f, n) => R.slice(-n).reduce((a, r) => a + (r[f] || 0), 0);
const CHIP_TABS = [['inst', '法人買賣'], ['margin', '融資融券'], ['sbl', '借券／當沖'], ['qfii', '外資持股'], ['bigflow', '大戶買賣超'], ['holding', '股權分散']];

function renderChips(s, body) {
  const R = s._rows, W = s._weeks;
  const a = R.at(-1) || {};
  const card = (title, f) => {
    const st = streak(R, f);
    return `<div class="stat"><small>${title}</small><b class="${cls(st.sign)}">${st.n ? `連${st.sign > 0 ? '買' : '賣'} ${st.n} 日` : '—'}</b>
      <div class="kv"><span>今日 <b class="${cls(a[f])}">${fmtSigned(a[f], fmtVol)}</b></span><span>5日 <b class="${cls(sumN(R, f, 5))}">${fmtSigned(sumN(R, f, 5), fmtVol)}</b></span>
      <span>20日 <b class="${cls(sumN(R, f, 20))}">${fmtSigned(sumN(R, f, 20), fmtVol)}</b></span></div></div>`;
  };
  const b5 = R.at(-6) || R[0] || {};
  const hw = W.at(-1), hp = W.at(-5) || W[0];
  body.innerHTML = `<section class="card"><div class="card-h"><h3>籌碼日報</h3><small class="muted">${esc(ymd(a.date))}・單位：張</small></div>
    <div class="stats">${card('外資', 'fi')}${card('投信', 'it')}${card('自營商', 'dl')}${card('三大法人', 'tot')}
      <div class="stat"><small>融資餘額</small><b>${fmtVol(a.mbal)}</b><div class="kv"><span>5日 <b class="${cls(a.mbal - b5.mbal)}">${fmtSigned(a.mbal - b5.mbal, fmtVol)}</b></span><span>券資比 <b>${a.mbal ? ((a.sbal / a.mbal) * 100).toFixed(2) : '-'}%</b></span></div></div>
      <div class="stat"><small>借券賣出餘額</small><b>${fmtVol(a.sblb)}</b><div class="kv"><span>5日 <b class="${cls(a.sblb - b5.sblb)}">${a.sblb != null && b5.sblb != null ? fmtSigned(a.sblb - b5.sblb, fmtVol) : '-'}</b></span></div></div>
      <div class="stat"><small>外資持股</small><b>${a.qp != null ? a.qp + '%' : '-'}</b><div class="kv"><span>5日 <b class="${cls(a.qp - b5.qp)}">${a.qp != null && b5.qp != null ? fmtSigned(a.qp - b5.qp, (v) => v.toFixed(2)) : '-'}</b> 百分點</span></div></div>
      <div class="stat"><small>千張大戶</small><b>${hw ? hw.big1000.toFixed(2) + '%' : '-'}</b><div class="kv"><span>4週 <b class="${cls(hw && hp ? hw.big1000 - hp.big1000 : 0)}">${hw && hp ? fmtSigned(hw.big1000 - hp.big1000, (v) => v.toFixed(2)) : '-'}</b> 百分點</span></div></div>
    </div></section>
    <section class="card"><div class="chips" id="chip-tabs">${CHIP_TABS.map(([k, v], i) => `<button data-k="${k}" class="${i ? '' : 'on'}">${v}</button>`).join('')}</div><div id="chip-body"></div></section>`;
  const show = (k) => { chipCleanup.forEach((f) => f()); chipCleanup = []; $('#chip-body').innerHTML = CHIP_VIEWS[k](s); CHIP_AFTER[k]?.(s); };
  show('inst');
  onSeg('chip-tabs', show);
}

let chipCleanup = [];
// 週收盤：該週資料日（含）之前最後一個交易日的收盤
const weekClose = (R, d) => { let c = null; for (const r of R) { if (r.date > d) break; c = r.close; } return c; };
const CHIP_AFTER = {
  bigflow: (s) => {
    const W = s._weeks;
    const el = $('#bigflow-chart');
    if (!el || W.length < 2) return;
    const ch = LWC.createChart(el, chartOptions({ leftPriceScale: { visible: true, borderColor: 'transparent' }, rightPriceScale: { borderColor: 'transparent', scaleMargins: { top: 0.08, bottom: 0.38 } }, handleScroll: false, handleScale: false }));
    const off = () => ch.remove();
    cleanup.push(off); chipCleanup.push(off);
    const dd = W.slice(1).map((w, i) => ({ time: w.d, value: +(w.big1000 - W[i].big1000).toFixed(2) }));
    const bars = ch.addHistogramSeries({ priceScaleId: 'flow', priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(2) } });
    ch.priceScale('flow').applyOptions({ scaleMargins: { top: 0.68, bottom: 0 } });
    bars.setData(dd.map((x) => ({ ...x, color: x.value >= 0 ? 'rgba(239,68,68,.85)' : 'rgba(16,185,129,.85)' })));
    const holders = ch.addLineSeries({ color: '#f5a524', lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'custom', formatter: (v) => fmtVol(Math.round(v)) } });
    holders.setData(W.filter((w) => w.holders).map((w) => ({ time: w.d, value: w.holders })));
    const small = ch.addLineSeries({ color: '#60a5fa', lineWidth: 2, priceScaleId: 'left', priceLineVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) + '%' } });
    ch.priceScale('left').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.38 } });
    small.setData(W.map((w) => ({ time: w.d, value: w.small50 })));
    ch.timeScale().fitContent();
    const leg = $('#bigflow-leg');
    const byD = new Map(W.map((w, i) => [w.d, [w, W[i - 1]]]));
    const showAt = (d) => {
      const [w, p] = byD.get(d) || [W.at(-1), W.at(-2)];
      const f = (x, y, fn) => (y == null || x == null ? '' : `<small class="${cls(x - y)}">（${fmtSigned(x - y, fn)}）</small>`);
      leg.innerHTML = `<span>${ymd(w.d)}</span><span><i class="dot" style="background:#ef4444"></i>大戶 ${p ? `<b class="${cls(w.big1000 - p.big1000)}">${fmtSigned(w.big1000 - p.big1000, (v) => v.toFixed(2))}</b> 百分點` : '-'}</span>
        <span><i class="dot" style="background:#f5a524"></i>股東 <b>${fmtVol(w.holders)}</b>${f(w.holders, p?.holders, fmtVol)}</span>
        <span><i class="dot" style="background:#60a5fa"></i>散戶 <b>${w.small50.toFixed(2)}%</b>${f(w.small50, p?.small50, (v) => v.toFixed(2))}</span>`;
    };
    ch.subscribeCrosshairMove((pt) => showAt(pt?.time ? (typeof pt.time === 'string' ? pt.time : `${pt.time.year}-${String(pt.time.month).padStart(2, '0')}-${String(pt.time.day).padStart(2, '0')}`) : null));
    showAt(null);
  },
};
const desc = (R, n = 60) => [...R].reverse().slice(0, n);
const td = (v, f = fmtVol) => `<td class="${cls(v)}">${v == null ? '-' : fmtSigned(v, f)}</td>`;
const CHIP_VIEWS = {
  inst: (s) => `<div class="scroll"><table class="tbl"><thead><tr><th>日期</th><th>外資</th><th>投信</th><th>自營商</th><th>合計</th><th>收盤</th><th>漲跌</th></tr></thead><tbody>
    ${desc(s._rows).map((r) => `<tr><td>${md(r.date)}</td>${td(r.fi)}${td(r.it)}${td(r.dl)}${td(r.tot)}<td>${fmtPrice(r.close)}</td>${td(r.change, fmtNum)}</tr>`).join('')}</tbody></table></div><p class="muted pad-s">單位：張</p>`,
  margin: (s) => {
    const R = s._rows;
    return `<div class="scroll"><table class="tbl"><thead><tr><th>日期</th><th>資買</th><th>資賣</th><th>資餘額</th><th>資增減</th><th>券賣</th><th>券買</th><th>券餘額</th><th>券增減</th><th>券資比</th><th>資券互抵</th></tr></thead><tbody>
    ${R.map((r, i) => [r, R[i - 1]]).reverse().slice(0, 60).map(([r, p]) => `<tr><td>${md(r.date)}</td><td>${fmtVol(r.mb)}</td><td>${fmtVol(r.ms)}</td><td><b>${fmtVol(r.mbal)}</b></td>${td(p && r.mbal != null ? r.mbal - p.mbal : null)}
      <td>${fmtVol(r.ss)}</td><td>${fmtVol(r.sb)}</td><td><b>${fmtVol(r.sbal)}</b></td>${td(p && r.sbal != null ? r.sbal - p.sbal : null)}<td>${r.mbal ? ((r.sbal / r.mbal) * 100).toFixed(2) + '%' : '-'}</td><td>${fmtVol(r.off)}</td></tr>`).join('')}</tbody></table></div><p class="muted pad-s">單位：張</p>`;
  },
  sbl: (s) => {
    const R = s._rows;
    return `<div class="scroll"><table class="tbl"><thead><tr><th>日期</th><th>借券賣出餘額</th><th>增減</th><th>當沖量</th><th>成交量</th><th>當沖率</th><th>收盤</th></tr></thead><tbody>
    ${R.map((r, i) => [r, R[i - 1]]).reverse().slice(0, 60).map(([r, p]) => `<tr><td>${md(r.date)}</td><td>${fmtVol(r.sblb)}</td>${td(p && r.sblb != null && p.sblb != null ? r.sblb - p.sblb : null)}
      <td>${fmtVol(r.dtv)}</td><td>${fmtVol(r.volume)}</td><td>${r.dtv != null && r.volume ? ((r.dtv / r.volume) * 100).toFixed(1) + '%' : '-'}</td><td>${fmtPrice(r.close)}</td></tr>`).join('')}</tbody></table></div><p class="muted pad-s">單位：張</p>`;
  },
  qfii: (s) => {
    const R = s._rows;
    return `<div class="scroll"><table class="tbl"><thead><tr><th>日期</th><th>外資持股%</th><th>增減(百分點)</th><th>外資買賣超(張)</th><th>收盤</th></tr></thead><tbody>
    ${R.map((r, i) => [r, R[i - 1]]).reverse().slice(0, 60).map(([r, p]) => `<tr><td>${md(r.date)}</td><td>${r.qp ?? '-'}</td>${td(p && r.qp != null && p.qp != null ? +(r.qp - p.qp).toFixed(2) : null, (v) => v.toFixed(2))}${td(r.fi)}<td>${fmtPrice(r.close)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  bigflow: (s) => {
    const W = s._weeks;
    if (W.length < 2) return '<div class="muted pad">集保資料需要兩週以上（每週六更新，個股歷史會逐步補齊）</div>';
    const rows = W.map((w, i) => [w, W[i - 1]]).slice(1).reverse();
    const dv = (x, y, fn, unit = '') => (y == null || x == null ? '<td>-</td>' : `<td class="${cls(x - y)}">${fmtSigned(x - y, fn)}${unit}</td>`);
    return `<div class="legend" id="bigflow-leg"></div><div class="chart chart-bigflow" id="bigflow-chart"></div>
      <p class="muted pad-s">柱：千張大戶持股比例週增減（紅＝大戶買超、綠＝大戶賣超）・金線：總股東人數（右軸）・藍線：50 張以下散戶持股%（左軸）。大戶增、股東人數與散戶比例減，代表籌碼往大戶集中。</p>
      <div class="scroll"><table class="tbl"><thead><tr><th>週</th><th>週收盤</th><th>千張大戶%</th><th>大戶買賣超<small>百分點</small></th><th>股東人數</th><th>增減</th><th>散戶%</th><th>增減<small>百分點</small></th></tr></thead><tbody>
      ${rows.map(([w, p]) => `<tr><td>${ymd(w.d).slice(2)}</td><td>${fmtPrice(weekClose(s._rows, w.d))}</td><td>${w.big1000.toFixed(2)}</td>${dv(w.big1000, p.big1000, (v) => v.toFixed(2))}
        <td>${fmtVol(w.holders)}</td>${dv(w.holders, p.holders, fmtVol)}<td>${w.small50.toFixed(2)}</td>${dv(w.small50, p.small50, (v) => v.toFixed(2))}</tr>`).join('')}</tbody></table></div>`;
  },
  holding: (s) => {
    const W = s._weeks;
    if (!W.length) return '<div class="muted pad">尚無集保資料（每週更新，個股歷史會逐步補齊）</div>';
    const a = W.at(-1), b = W.at(-2);
    const lv = s.holding.levels || {};
    const cur = lv[a.d] || [], prev = new Map((lv[b?.d] || []).map((x) => [x[0], x]));
    const mx = Math.max(...cur.map((x) => x[3] || 0), 1);
    const dd = (x, y, f = (v) => v.toFixed(2)) => (y == null ? '' : `<small class="${cls(x - y)}">${fmtSigned(x - y, f)}</small>`);
    return `<div class="stats">
        <div class="stat"><small>千張大戶</small><b>${a.big1000.toFixed(2)}%</b>${dd(a.big1000, b?.big1000)}</div>
        <div class="stat"><small>400張以上</small><b>${a.big400.toFixed(2)}%</b>${dd(a.big400, b?.big400)}</div>
        <div class="stat"><small>50張以下散戶</small><b>${a.small50.toFixed(2)}%</b>${dd(a.small50, b?.small50)}</div>
        <div class="stat"><small>股東人數</small><b>${fmtVol(a.holders)}</b>${dd(a.holders, b?.holders, fmtVol)}</div></div>
      <p class="muted pad-s">資料週 ${esc(a.d)}${b ? `（與 ${esc(b.d)} 比較）` : ''}</p>
      ${cur.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>持股分級</th><th>人數</th><th>週增減</th><th>占比%</th><th></th><th>週增減</th></tr></thead><tbody>
      ${cur.map((x) => { const p = prev.get(x[0]); return `<tr><td>${esc(s.holding.labels[x[0]] || x[0])}</td><td>${fmtVol(x[1])}</td>${td(p ? x[1] - p[1] : null)}
        <td>${(x[3] ?? 0).toFixed(2)}</td><td class="barcell"><i style="width:${(x[3] / mx) * 100}%"></i></td>${td(p ? +(x[3] - p[3]).toFixed(2) : null, (v) => v.toFixed(2))}</tr>`; }).join('')}</tbody></table></div>` : ''}
      <h4>大戶持股趨勢</h4><div class="scroll"><table class="tbl"><thead><tr><th>週</th><th>千張大戶%</th><th>400張以上%</th><th>50張以下%</th><th>股東人數</th></tr></thead><tbody>
      ${[...W].reverse().map((w) => `<tr><td>${w.d}</td><td>${w.big1000}</td><td>${w.big400}</td><td>${w.small50}</td><td>${fmtVol(w.holders)}</td></tr>`).join('')}</tbody></table></div>`;
  },
};

// ---- 基本面 ----
function renderFund(s, body) {
  const R = s._rows, rev = s._revenue, a = R.at(-1) || {};
  const pes = R.map((r) => r.pe).filter((x) => x > 0).sort((x, y) => x - y);
  const pctile = a.pe > 0 && pes.length ? Math.round((pes.filter((x) => x <= a.pe).length / pes.length) * 100) : null;
  const lastRev = rev.at(-1);
  const F = s._fin || [];
  const ttm = F.length >= 4 && F.slice(-4).every((x) => x.eps != null) ? F.slice(-4).reduce((t, x) => t + x.eps, 0) : null;
  body.innerHTML = `<section class="card"><div class="card-h"><h3>估值</h3><small class="muted">${esc(ymd(a.date))}</small></div>
      <div class="stats">
        <div class="stat"><small>本益比</small><b>${a.pe ? fmtNum(a.pe, 2) : '-'}</b>${pctile != null ? `<div class="kv"><span>位於近 ${Math.round(R.length / 250 * 10) / 10} 年 <b>${pctile}%</b> 分位</span></div>` : ''}</div>
        <div class="stat"><small>股價淨值比</small><b>${a.pb ? fmtNum(a.pb, 2) : '-'}</b></div>
        <div class="stat"><small>殖利率</small><b>${a.dy != null ? a.dy + '%' : '-'}</b></div>
        ${ttm != null ? `<div class="stat"><small>近四季 EPS</small><b class="${cls(ttm)}">${fmtNum(ttm, 2)}</b><div class="kv"><span>${esc(F.at(-4).yq)}～${esc(F.at(-1).yq)} 財報</span></div></div>`
          : `<div class="stat"><small>近四季 EPS（推估）</small><b>${a.pe > 0 ? fmtNum(a.close / a.pe, 2) : '-'}</b><div class="kv"><span>收盤 ÷ 本益比</span></div></div>`}
        ${lastRev ? `<div class="stat"><small>${esc(lastRev.ym)} 營收</small><b>${fmtNum(lastRev.rev / 1e5, 2)} 億</b><div class="kv"><span>年增 <b class="${cls(lastRev.yoy)}">${pctTxt(lastRev.yoy)}</b></span><span>累計年增 <b class="${cls(lastRev.cum_yoy)}">${pctTxt(lastRev.cum_yoy)}</b></span></div></div>` : ''}
      </div></section>
    ${finHTML(F)}
    ${divPolicyHTML(s, F)}
    <section class="card"><div class="card-h"><h3>本益比河流圖</h3><small class="muted">以每日本益比反推近四季 EPS，乘上不同倍數</small></div><div class="legend" id="river-legend"></div><div class="chart chart-fund" id="river"></div></section>
    <section class="card"><div class="card-h"><h3>月營收</h3><small class="muted">柱：營收（億）・線：年增率%</small></div><div class="chart chart-fund" id="rev-chart"></div>
      <div class="scroll"><table class="tbl"><thead><tr><th>年月</th><th>營收(億)</th><th>月增</th><th>年增</th><th>累計年增</th></tr></thead><tbody>
      ${[...rev].reverse().slice(0, 13).map((r) => `<tr><td>${esc(r.ym)}</td><td>${fmtNum(r.rev / 1e5, 2)}</td>${td(r.mom, (v) => v.toFixed(2) + '%')}${td(r.yoy, (v) => v.toFixed(2) + '%')}${td(r.cum_yoy, (v) => v.toFixed(2) + '%')}</tr>`).join('') || '<tr><td colspan="5" class="muted">尚無月營收資料（ETF 無營收）</td></tr>'}</tbody></table></div>
      ${lastRev?.note ? `<p class="muted pad-s">公司說明：${esc(lastRev.note)}</p>` : ''}</section>`;

  drawFin(F);
  // 河流圖
  const pts = R.filter((r) => r.pe > 0);
  if (pts.length > 20) {
    const q = (p) => pes[Math.floor((pes.length - 1) * p)];
    const lo = q(0.05), hi = q(0.95);
    const mults = Array.from({ length: 6 }, (_, i) => Math.round((lo + ((hi - lo) * i) / 5) * 2) / 2);
    const colors = ['#1e3a5f', '#1d4e6f', '#16697a', '#3f7d5c', '#7a6a2a', '#8a3b3b'];
    const ch = LWC.createChart($('#river'), chartOptions());
    cleanup.push(() => ch.remove());
    const series = mults.map((m, i) => {
      const sr = ch.addLineSeries({ color: colors[i], lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      sr.setData(pts.map((r) => ({ time: r.date, value: (r.close / r.pe) * m })));
      return sr;
    });
    const price = ch.addLineSeries({ color: '#f5c542', lineWidth: 2, priceLineVisible: false });
    price.setData(pts.map((r) => ({ time: r.date, value: r.close })));
    ch.timeScale().fitContent();
    const leg = (r) => ($('#river-legend').innerHTML = `<span class="muted">${ymd(r.date)}</span><span style="color:#f5c542">股價 <b>${fmtPrice(r.close)}</b></span>` +
      mults.map((m, i) => `<span style="color:${colors[i] === '#1e3a5f' ? '#60a5fa' : colors[i]}">${m}倍 <b>${fmtNum((r.close / r.pe) * m, 1)}</b></span>`).join(''));
    leg(pts.at(-1));
    const byDate = new Map(pts.map((r) => [r.date, r]));
    ch.subscribeCrosshairMove((e) => leg(byDate.get(e.time) || pts.at(-1)));
    void series;
  } else $('#river').outerHTML = '<div class="muted pad">本益比資料不足（虧損或 ETF 無本益比）</div>';

  // 月營收圖
  if (rev.length) {
    const ch = LWC.createChart($('#rev-chart'), chartOptions({ leftPriceScale: { visible: true, borderColor: 'transparent' }, handleScroll: false, handleScale: false }));
    cleanup.push(() => ch.remove());
    const bars = ch.addHistogramSeries({ color: '#3b82f6', priceLineVisible: false, lastValueVisible: false });
    bars.setData(rev.map((r) => ({ time: r.ym + '-01', value: r.rev / 1e5 })));
    const yoy = ch.addLineSeries({ color: '#f5c542', priceScaleId: 'left', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
    yoy.setData(rev.filter((r) => r.yoy != null).map((r) => ({ time: r.ym + '-01', value: r.yoy })));
    ch.applyOptions({ localization: { locale: 'zh-TW', dateFormat: 'yyyy/MM' } });
    ch.timeScale().fitContent();
  } else $('#rev-chart').remove();
}

// ---- 財報（單季）與股利政策 ----
const pctOf = (x, base) => (x != null && base ? (x / base) * 100 : null);
const pctCell = (v) => `<td>${v == null ? '-' : v.toFixed(2) + '%'}</td>`;
// 年度 EPS：四季都有才加總
function annualEPS(F) {
  const y = {};
  for (const x of F) if (x.eps != null) (y[x.yq.slice(0, 4)] ??= []).push(x.eps);
  return Object.fromEntries(Object.entries(y).filter(([, a]) => a.length === 4).map(([k, a]) => [k, a.reduce((t, v) => t + v, 0)]));
}

function finHTML(F) {
  if (!F.length) return '<section class="card"><div class="card-h"><h3>財務報表</h3></div><div class="muted pad">尚無財報資料（ETF 無財報；新上市公司或資料尚在補抓中）</div></section>';
  const byYQ = new Map(F.map((x) => [x.yq, x]));
  const prevY = (x) => byYQ.get(`${+x.yq.slice(0, 4) - 1}${x.yq.slice(4)}`);
  const last = F.at(-1), ly = prevY(last);
  const m = (x, k) => pctOf(x?.[k], x?.rev);
  const dd = (a, b, f = (v) => v.toFixed(2)) => (a == null || b == null ? '' : `<span>去年同期 <b class="${cls(a - b)}">${fmtSigned(a - b, f)}</b>${f === fmtVol ? '' : ' 百分點'}</span>`);
  const ann = annualEPS(F);
  const years = Object.keys(ann).sort().reverse().slice(0, 5);
  return `<section class="card"><div class="card-h"><h3>財務報表（單季）</h3><small class="muted">來源：公開資訊觀測站綜合損益表；單季由累計數換算</small></div>
    <div class="stats">
      <div class="stat"><small>${esc(last.yq)} EPS</small><b class="${cls(last.eps)}">${last.eps == null ? '-' : fmtNum(last.eps, 2)}</b><div class="kv">${ly?.eps != null && last.eps != null ? `<span>去年同期 ${fmtNum(ly.eps, 2)}，<b class="${cls(last.eps - ly.eps)}">${ly.eps > 0 ? pctTxt(((last.eps - ly.eps) / ly.eps) * 100) : fmtSigned(last.eps - ly.eps, (v) => v.toFixed(2))}</b></span>` : ''}</div></div>
      <div class="stat"><small>毛利率</small><b>${m(last, 'gp') == null ? '-' : m(last, 'gp').toFixed(2) + '%'}</b><div class="kv">${dd(m(last, 'gp'), m(ly, 'gp'))}</div></div>
      <div class="stat"><small>營業利益率</small><b>${m(last, 'op') == null ? '-' : m(last, 'op').toFixed(2) + '%'}</b><div class="kv">${dd(m(last, 'op'), m(ly, 'op'))}</div></div>
      <div class="stat"><small>淨利率</small><b>${m(last, 'ni') == null ? '-' : m(last, 'ni').toFixed(2) + '%'}</b><div class="kv">${dd(m(last, 'ni'), m(ly, 'ni'))}</div></div>
      ${years.length ? `<div class="stat"><small>年度 EPS</small><div class="kv">${years.map((y) => `<span>${y} <b class="${cls(ann[y])}">${fmtNum(ann[y], 2)}</b></span>`).join('')}</div></div>` : ''}
    </div>
    <div class="legend" id="fin-legend"><span><i class="dot" style="background:#f23645"></i>EPS（柱，右軸）</span><span><i class="dot" style="background:#f5c542"></i>毛利率</span><span><i class="dot" style="background:#4fc3f7"></i>營益率</span><span><i class="dot" style="background:#c084fc"></i>淨利率（左軸 %）</span></div>
    <div class="chart chart-fund" id="fin-chart"></div>
    <div class="scroll"><table class="tbl"><thead><tr><th>季別</th><th>營收(億)</th><th>營收年增</th><th>毛利率</th><th>營益率</th><th>淨利率</th><th>EPS</th><th>EPS 年增</th></tr></thead><tbody>
    ${[...F].reverse().slice(0, 12).map((x) => { const p = prevY(x); return `<tr><td>${esc(x.yq)}</td><td>${x.rev == null ? '-' : fmtNum(x.rev / 1e5, 2)}</td>${td(p?.rev && x.rev != null ? ((x.rev - p.rev) / Math.abs(p.rev)) * 100 : null, (v) => v.toFixed(2) + '%')}
      ${pctCell(m(x, 'gp'))}${pctCell(m(x, 'op'))}${pctCell(m(x, 'ni'))}<td class="${cls(x.eps)}"><b>${x.eps == null ? '-' : fmtNum(x.eps, 2)}</b></td>${td(p?.eps != null && x.eps != null ? x.eps - p.eps : null, (v) => v.toFixed(2))}</tr>`; }).join('')}</tbody></table></div>
    <p class="muted pad-s">EPS 年增為與去年同一季相比的差額（元）。金融保險業沒有毛利率；銀行營收以利息淨收益加利息以外淨損益計。</p></section>`;
}

function drawFin(F) {
  const el = $('#fin-chart');
  if (!el || F.length < 2) return;
  const ch = LWC.createChart(el, chartOptions({ leftPriceScale: { visible: true, borderColor: 'transparent' }, handleScroll: false, handleScale: false }));
  cleanup.push(() => ch.remove());
  // 季別轉成該季最後一天，給時間軸用
  const t = (yq) => `${yq.slice(0, 4)}-${String(+yq.slice(5) * 3).padStart(2, '0')}-28`;
  const eps = ch.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(2) } });
  eps.setData(F.filter((x) => x.eps != null).map((x) => ({ time: t(x.yq), value: x.eps, color: x.eps >= 0 ? 'rgba(242,54,69,.75)' : 'rgba(16,185,129,.75)' })));
  for (const [k, c] of [['gp', '#f5c542'], ['op', '#4fc3f7'], ['ni', '#c084fc']]) {
    const d = F.map((x) => ({ time: t(x.yq), value: pctOf(x[k], x.rev) })).filter((x) => x.value != null);
    if (!d.length) continue;
    const l = ch.addLineSeries({ color: c, lineWidth: 2, priceScaleId: 'left', priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) + '%' } });
    l.setData(d);
  }
  ch.applyOptions({ localization: { locale: 'zh-TW', dateFormat: 'yyyy/MM' } });
  ch.timeScale().fitContent();
}

function divPolicyHTML(s, F) {
  const D = s.div || [];
  if (!D.length) return '<section class="card"><div class="card-h"><h3>股利政策</h3></div><div class="muted pad">2018 年以來沒有除權息紀錄，或資料尚在補抓中</div></section>';
  const { date: today } = tpeNow();
  const ann = annualEPS(F);
  const byY = {};
  for (const [d, cash, stk] of D) {
    const e = (byY[d.slice(0, 4)] ??= { cash: 0, stk: 0, n: 0, fut: 0 });
    e.cash += cash || 0; e.stk += (stk || 0) / 100; e.n++; if (d > today) e.fut++;
  }
  // 殖利率：現金股利 ÷ 當年平均收盤（只算網站保有的股價）
  const avg = {};
  for (const r of s._rows) { const y = r.date.slice(0, 4); (avg[y] ??= [0, 0]); avg[y][0] += r.close; avg[y][1]++; }
  const ys = Object.keys(byY).sort().reverse();
  let streak = 0;
  const cy = +today.slice(0, 4);
  for (let y = cy; byY[y]?.cash > 0 || (y === cy && !byY[y]); y--) { if (byY[y]?.cash > 0) streak++; if (y < cy - 30) break; }
  return `<section class="card"><div class="card-h"><h3>股利政策</h3><small class="muted">依除權息日所在年度彙總（證交所、櫃買中心除權息資料）</small></div>
    <div class="kv"><span>近年連續配發現金股利 <b>${streak}</b> 年</span>${byY[cy] ? `<span>${cy} 年已${byY[cy].fut ? '公告' : '發放'} <b>${byY[cy].n}</b> 次${byY[cy].fut ? `（含 ${byY[cy].fut} 次尚未除息）` : ''}</span>` : ''}</div>
    <div class="scroll"><table class="tbl"><thead><tr><th>年度</th><th>次數</th><th>現金股利</th><th>股票股利</th><th>合計(元)</th><th>殖利率<small>÷當年均價</small></th><th>配發率<small>現金÷前一年EPS</small></th></tr></thead><tbody>
    ${ys.map((y) => { const e = byY[y]; const a = avg[y] && avg[y][1] >= 20 ? avg[y][0] / avg[y][1] : null; const eps = ann[+y - 1];
      return `<tr><td>${y}${e.fut ? ' <small class="muted">含預告</small>' : ''}</td><td>${e.n}</td><td><b>${fmtNum(e.cash, 2)}</b></td><td>${e.stk ? fmtNum(e.stk, 2) : '-'}</td><td>${fmtNum(e.cash + e.stk, 2)}</td>
        <td>${a ? ((e.cash / a) * 100).toFixed(2) + '%' : '-'}</td><td>${eps > 0 ? ((e.cash / eps) * 100).toFixed(0) + '%' : '-'}</td></tr>`; }).join('')}</tbody></table></div>
    <h4>每次除權息</h4><div class="scroll"><table class="tbl"><thead><tr><th>除權息日</th><th>現金股利(元)</th><th>股票股利(元)</th><th></th></tr></thead><tbody>
    ${[...D].reverse().slice(0, 16).map(([d, cash, stk]) => `<tr><td>${esc(ymd(d))}</td><td>${fmtNum(cash, 4).replace(/\.?0+$/, '')}</td><td>${stk ? fmtNum(stk / 100, 4).replace(/\.?0+$/, '') : '-'}</td><td>${d > today ? '<span class="kind k-ex">即將除權息</span>' : ''}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted pad-s">股票股利以每股配發面額（元）表示，1 元＝每千股配 100 股。配發率以發放年度的現金股利對比前一年度 EPS，季配息公司的所屬年度可能略有落差，僅供參考。</p></section>`;
}

// ---------------- 族群 ----------------
async function renderTag(name) {
  name = decodeURIComponent(name || '');
  const { data, date } = await quotes().catch(() => ({ data: {} }));
  const rows = Object.entries(data).filter(([, v]) => (v[8] || []).includes(name)).sort((a, z) => z[1][5] - a[1][5])
    .map(([c, v]) => [c, v[0], v[3], v[5], Math.round(v[7] / 1e6) / 100]);
  const amt = rows.reduce((a, r) => a + r[4], 0);
  const pct = amt ? rows.reduce((a, r) => a + r[3] * r[4], 0) / amt : null;
  view.innerHTML = `<section class="card"><button class="back" id="back">← 返回</button>
    <div class="card-h"><h3>族群：${esc(name)}</h3><small class="muted">${esc(ymd(date))}・${rows.length} 檔・成交值加權 <b class="${cls(pct)}">${pctTxt(pct)}</b></small></div>
    ${rows.length ? rankTable(rows, '成交值(億)') : '<div class="muted pad">沒有這個族群的股票</div>'}
    <p class="muted pad-s">族群分類來自櫃買中心產業價值鏈資訊平台。</p></section>`;
  $('#back').onclick = goBack;
  view.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code); });
}

// ---------------- 選股 ----------------
// 選股條件：同類型整合成一張卡片，卡片內的選項用短標籤（[分類, [[條件 id, 短標籤], ...]]）
const SC_FAMILIES = [
  ['價格型態', [
    ['日出', [['sunrise_d', '日'], ['sunrise_w', '週'], ['sunrise_m', '月']]],
    ['日落', [['sunset_d', '日'], ['sunset_w', '週'], ['sunset_m', '月']]],
    ['K 線型態', [['needle', '爆量金針探底'], ['breakout', '創 20 日新高']]],
  ]],
  ['技術指標', [
    ['均線', [['ma_bull', '多頭排列'], ['ma20_up', '月線上揚站上'], ['above_ma60', '站上季線']]],
    ['指標交叉', [['kd_golden', 'KD 黃金交叉'], ['macd_zero', 'MACD 零軸上金叉']]],
  ]],
  ['籌碼', [
    ['法人買超', [['foreign_streak', '外資連買'], ['trust_streak', '投信連買'], ['inst_sync', '土洋同買']]],
    ['持股變化', [['big_holder_up', '千張大戶增持'], ['qfii_up', '外資持股增'], ['chip_stable', '融資減價漲']]],
    // 美股
    ['內部人', [['insider_buy', '內部人買進'], ['insider_sell', '內部人大額賣出']]],
    ['機構與放空', [['inst_up', '機構持股增'], ['short_high', '放空比例高']]],
  ]],
  ['基本面與題材', [
    ['題材與價值', [['funding', '發債籌資題材'], ['value', '低本益比高殖利率']]],
    ['財報', [['rev_growth', '營收年增 20%'], ['eps_turn', 'EPS 轉正']]],
    ['事件', [['offering', '近期增資發行'], ['lockup_soon', '即將解禁']]],
  ]],
];
async function renderScreener(arg) {
  view.innerHTML = '<section class="card"><div class="skeleton" style="height:200px"></div></section>';
  let sc;
  try { sc = await load('screener.json'); } catch (e) { view.innerHTML = errorBox(e); return; }
  const list = sc.strategies;
  const byId = Object.fromEntries(list.map((x) => [x.id, x]));
  const ev = await load('events.json').catch(() => null);
  let sel = (arg ? decodeURIComponent(arg).split('+') : store.get('scSel', ['sunrise_d'])).filter((i) => byId[i]);
  let mode = store.get('scMode', 'and');
  let sortI = null, dir = -1;
  // 每個條件符合的股票代號，用來即時算「加選這個條件後還剩幾檔」
  const sets = Object.fromEntries(list.map((x) => [x.id, new Set(x.rows.map((r) => r[0]))]));
  const countFor = (ids) => {
    if (!ids.length) return 0;
    if (mode === 'or') { const u = new Set(); for (const i of ids) for (const c of sets[i]) u.add(c); return u.size; }
    const [first, ...rest] = ids.map((i) => sets[i]).sort((x, y) => x.size - y.size);
    let n = 0; for (const c of first) if (rest.every((s) => s.has(c))) n++; return n;
  };
  view.innerHTML = `<section class="card"><div class="card-h"><h3>選股條件</h3><small class="muted">資料日期 ${esc(ymd(sc.date))}・可複選・數字為選下去後的檔數</small></div>
    <div class="toolbar">${segHTML('sc-mode', [['and', '全部符合'], ['or', '任一符合']], mode)}<button class="btn ghost" id="sc-clear">清除條件</button></div>
    ${SC_FAMILIES.filter(([, fams]) => fams.some(([, opts]) => opts.some(([i]) => byId[i]))).map(([cat, fams]) => `<div class="sc-cat"><h4>${cat}</h4><div class="fams">${fams.map(([title, opts]) => {
      const items = opts.filter(([i]) => byId[i]);
      return items.length ? `<div class="fam"><div class="fam-t">${esc(title)}</div><div class="fam-o">${items.map(([i, label]) =>
        `<button class="strat opt" data-id="${i}" aria-pressed="false" title="${esc(byId[i].desc)}">${esc(label)}<span>${byId[i].rows.length}</span></button>`).join('')}</div></div>` : '';
    }).join('')}</div></div>`).join('')}</section>
    <section class="card"><div class="card-h"><h3 id="sc-title"></h3><small class="muted" id="sc-count"></small></div><div id="sc-desc"></div><div id="sc-res"></div>
    <p class="muted pad-s">${isUS ? '技術面條件已排除 5 日均量低於 30 萬股的冷門股；內部人、放空、機構持股、財報與事件條件依 SEC 申報與 FINRA 資料計算。' : '已排除 5 日均量低於 300 張的冷門股。'}選股結果只是篩選條件，不構成投資建議。</p></section>`;

  const draw = () => {
    view.querySelectorAll('.strat').forEach((b) => {
      const id = b.dataset.id, on = sel.includes(id);
      const n = countFor(on ? sel : [...sel, id]);
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.classList.toggle('zero', n === 0);
      b.querySelector('span').textContent = n;
      b.title = `${byId[id].desc}\n${on ? '目前結果' : sel.length ? (mode === 'and' ? '加選後剩' : '加選後共') : '符合'} ${n} 檔`;
    });
    store.set('scSel', sel); store.set('scMode', mode);
    history.replaceState(null, '', '#/screener/' + sel.join('+'));
    $('#sc-desc').innerHTML = sel.map((i) => `<div class="kv"><span><b>${esc(byId[i].name)}</b>：${esc(byId[i].desc)}</span></div>`).join('');
    if (!sel.length) { $('#sc-title').textContent = '請選擇條件'; $('#sc-count').textContent = ''; $('#sc-res').innerHTML = '<div class="muted pad">點選上方條件開始篩選，可同時選多個</div>'; return; }
    const map = new Map();
    for (const i of sel) for (const r of byId[i].rows) {
      const x = map.get(r[0]) || { code: r[0], name: r[1], close: r[2], pct: r[3], hits: {} };
      x.hits[i] = r.slice(4); map.set(r[0], x);
    }
    let rows = [...map.values()].filter((x) => (mode === 'and' ? sel.every((i) => x.hits[i]) : true));
    const showCols = sel.length <= 3;
    const cols = [['code', '代號'], ['name', '名稱'], ['close', '收盤'], ['pct', '漲跌%'],
      ...(showCols ? sel.map((i) => [i, `${byId[i].name}・${byId[i].cols[4]}`]) : []), ['ev', '近期重大訊息']];
    const val = (x, k) => (k === 'n' ? Object.keys(x.hits).length : k === 'ev' ? upcoming(ev, x.code)?.[0] || '9999' : byId[k] ? x.hits[k]?.[0] ?? null : x[k]);
    rows.sort((a, z) => (sortI == null ? (val(z, 'n') - val(a, 'n')) || (z.pct - a.pct) : dir * ((val(a, cols[sortI][0]) ?? -Infinity) > (val(z, cols[sortI][0]) ?? -Infinity) ? 1 : -1)));
    $('#sc-title').textContent = sel.map((i) => byId[i].name).join(mode === 'and' ? ' ＋ ' : ' 或 ');
    $('#sc-count').textContent = `共 ${rows.length} 檔`;
    const cell = (v) => (v == null ? '<span class="muted">—</span>' : typeof v === 'number' ? (Number.isInteger(v) ? fmtVol(v) : fmtNum(v, 2)) : esc(v));
    $('#sc-res').innerHTML = rows.length ? `<div class="scroll"><table class="tbl rank sortable"><thead><tr>${cols.map(([, h], i) => `<th data-i="${i}">${esc(h)}</th>`).join('')}<th></th></tr></thead><tbody>
      ${rows.slice(0, 200).map((x) => `<tr data-code="${esc(x.code)}"><td><b>${esc(x.code)}</b></td><td>${esc(x.name)}</td><td class="${cls(x.pct)}">${fmtPrice(x.close)}</td><td class="${cls(x.pct)}">${pctTxt(x.pct)}</td>
        ${showCols ? sel.map((i) => `<td>${cell(x.hits[i]?.[0])}</td>`).join('') : ''}
        <td class="evcell">${(() => { const e = upcoming(ev, x.code); return e ? evBadge(e) : '<span class="muted">—</span>'; })()}</td>
        <td><button class="x star-s ${inWatch(x.code) ? 'on' : ''}" data-w="${esc(x.code)}" aria-label="加入自選">${inWatch(x.code) ? '★' : '☆'}</button></td></tr>`).join('')}</tbody></table></div>`
      : '<div class="muted pad">沒有股票同時符合這些條件，可以改成「任一符合」或減少條件</div>';
  };
  draw();
  onSeg('sc-mode', (k) => { mode = k; draw(); });
  $('#sc-clear').onclick = () => { sel = []; draw(); };
  view.addEventListener('click', (e) => {
    const st = e.target.closest('.strat[data-id]');
    if (st) { const i = st.dataset.id; sel = sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i]; sortI = null; draw(); return; }
    const th = e.target.closest('th[data-i]');
    if (th) { const i = +th.dataset.i; dir = sortI === i ? -dir : -1; sortI = i; draw(); return; }
    const w = e.target.closest('[data-w]');
    if (w) { e.stopPropagation(); toggleWatch(w.dataset.w); draw(); return; }
    const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code);
  });
}

// ---------------- 自選 ----------------
const WATCH_FILTERS = [
  ['all', '全部'], ['sunset_d', '日級別日落'], ['sunset_w', '週級別日落'], ['sunset_m', '月級別日落'],
  ['ma20_down', '月線下彎且跌破'], ['kd_dead', 'KD 死亡交叉'], ['margin_drop', '融資使用率減少 10%'], ['lightning', '高檔爆量避雷針'],
];
const EV_KIND = {
  exdiv: ['除權息', 'k-ex'], conf: ['法說會', 'k-conf'], agm: ['股東會', 'k-agm'], high: ['創新高', 'k-high'], rev: ['營收公布', 'k-rev'], fin: ['財報公布', 'k-fin'],
  cb: ['可轉債', 'k-cb'], gdr: ['海外籌資', 'k-gdr'], bond: ['公司債', 'k-bond'], cap: ['現金增資', 'k-cap'],
  // 美股
  k8: ['重大事件', 'k-ev'], offer: ['增資發行', 'k-cap'], f144: ['預計賣股', 'k-sell'], holder: ['大股東', 'k-agm'], lockup: ['解禁', 'k-lock'],
  insb: ['內部人買進', 'k-high'], inss: ['內部人賣出', 'k-sell'], split: ['分割合併', 'k-split'],
};
const FUND_KINDS = new Set(['cb', 'gdr', 'bond', 'cap', ...(isUS ? ['k8', 'offer', 'f144', 'holder', 'insb', 'inss', 'fin', 'split'] : [])]); // 已發生的事：保留近 30 天 // 籌資類公告：已發生的事，保留近 30 天

function watchSignals(s) {
  const R = s._rows;
  const out = {};
  if (R.length < 3) return out;
  const a = R.at(-1), p = R.at(-2);
  if (a.close < p.low && a.close < a.open) out.sunset_d = `收黑，收盤 ${fmtPrice(a.close)} 跌破前一日低點 ${fmtPrice(p.low)}`;
  for (const [per, key, lbl] of [['W', 'sunset_w', '週'], ['M', 'sunset_m', '月']]) {
    const b = aggregate(R, per);
    if (b.length >= 2 && b.at(-1).close < b.at(-2).low && b.at(-1).close < b.at(-1).open) out[key] = `${lbl} K 收黑，收盤跌破前一${lbl}低點 ${fmtPrice(b.at(-2).low)}`;
  }
  const c = R.map((r) => r.close), m = sma(c, 20);
  if (m.at(-1) != null && m.at(-2) != null && m.at(-1) < m.at(-2) && a.close < m.at(-1)) out.ma20_down = `月線 ${fmtNum(m.at(-1), 2)} 向下，收盤在其下`;
  // KD 死亡交叉：昨日 K ≥ D，今日 K < D（K 由上往下跌破 D）
  const q = getParams(store).kd;
  const { K, D } = kd(R, q.n, q.k, q.d);
  if (K.at(-2) != null && K.at(-2) >= D.at(-2) && K.at(-1) < D.at(-1)) out.kd_dead = `KD(${q.n},${q.k},${q.d}) K ${K.at(-1).toFixed(1)} 跌破 D ${D.at(-1).toFixed(1)}（昨 K ${K.at(-2).toFixed(1)}、D ${D.at(-2).toFixed(1)}）`;
  const ref = R.at(-6);
  const use = (r) => (r?.mbal != null && r?.mlim ? (r.mbal / r.mlim) * 100 : null);
  if (ref) {
    const u0 = use(a), u5 = use(ref);
    if (u0 != null && u5) {
      if ((u5 - u0) / u5 >= 0.1) out.margin_drop = `融資使用率 ${u5.toFixed(2)}% → ${u0.toFixed(2)}%（5 日減少 ${(((u5 - u0) / u5) * 100).toFixed(0)}%）`;
    } else if (a.mbal != null && ref.mbal && (ref.mbal - a.mbal) / ref.mbal >= 0.1) {
      out.margin_drop = `融資餘額 5 日減少 ${(((ref.mbal - a.mbal) / ref.mbal) * 100).toFixed(0)}%`;
    }
  }
  const lt = lightning(R);
  if (lt) out.lightning = `前一日長上影收黑、量 ${lt[0]} 倍，今日 ${pctTxt(lt[1])}`;
  return out;
}

// 高檔爆量避雷針：前一日高檔長上影線收黑爆量，今日下跌
function lightning(R) {
  if (R.length < 27) return null;
  const sg = R.at(-2), t = R.at(-1);
  const { open: o, high: h, low: l, close: c, volume: v } = sg;
  if ([o, h, l, c, v].some((x) => x == null) || h <= l) return null;
  const body = Math.abs(c - o), upper = h - Math.max(o, c);
  // 高檔：收盤在 5 日線上，且最高價為 5 日新高（均含訊號當天）
  const ma5 = R.slice(-6, -1).reduce((a, r) => a + r.close, 0) / 5;
  const high5 = Math.max(...R.slice(-6, -1).map((r) => r.high));
  const avgv = R.slice(-7, -2).reduce((a, r) => a + (r.volume || 0), 0) / 5;
  if (c < o && upper >= 2 * Math.max(body, (h - l) * 0.05) && upper >= (h - l) * 0.5 && c > ma5 && h >= high5 && avgv && v >= 2 * avgv && t.close < c) {
    return [+(v / avgv).toFixed(1), ((t.close / c - 1) * 100)];
  }
  return null;
}

function newHighs(s) {
  // 近 5 個交易日內收盤創 52 週（約 250 日）新高
  const R = s._rows, out = [];
  for (let i = Math.max(1, R.length - 5); i < R.length; i++) {
    const prev = R.slice(Math.max(0, i - 250), i).map((r) => r.close);
    if (prev.length >= 60 && R[i].close > Math.max(...prev)) out.push([R[i].date, 'high', '創 52 週新高', `收盤 ${fmtPrice(R[i].close)}`]);
  }
  return out;
}

const WATCH_SORTS = [['manual', '自訂順序'], ['group', '族群'], ['pct', '漲跌幅', -1], ['chg', '漲跌點', -1], ['close', '收盤價', -1], ['amt', '成交金額', -1], ['sig', '警示訊號數', -1], ['ev', '近期重大訊息', 1], ['code', '股票代號', 1]];
let watchEditing = false;

async function renderWatch() {
  view.innerHTML = '<section class="card"><div class="skeleton" style="height:160px"></div></section>';
  const [{ data, date } = {}, ev] = await Promise.all([quotes().catch(() => ({ data: {} })), load('events.json').catch(() => null)]);
  const stocks = await Promise.all(watch.map((c) => loadStock(c).catch(() => null)));
  const sig = {}, highs = {};
  watch.forEach((c, i) => { if (stocks[i]) { sig[c] = watchSignals(stocks[i]); highs[c] = newHighs(stocks[i]); } });
  const label = (k) => WATCH_FILTERS.find((f) => f[0] === k)?.[1] || k;
  const nSig = watch.filter((c) => Object.keys(sig[c] || {}).length).length;
  const sst = store.get('watchSort', { k: 'manual', dir: 1 });
  const evc = (c, mobile) => { const e = upcoming(ev, c); return e ? evBadge(e) : mobile ? '' : '<span class="muted">—</span>'; };
  const gOrder = store.get('watchGroups', []);
  const get = (c, k) => { const d = data[c]; if (k === 'group') return groupOf(d); if (k === 'code') return c; if (k === 'sig') return Object.keys(sig[c] || {}).length; if (k === 'ev') return upcoming(ev, c)?.[0] ?? null; if (!d) return null; return { pct: d[5], chg: d[4], close: d[3], amt: d[7] }[k]; };
  const codes = sortCodes(watch, sst, get, watch, gOrder);
  const editing = watchEditing && (sst.k === 'manual' || sst.k === 'group');
  const NC = editing ? 6 : 7;
  const row = (c) => { const d = data[c] || []; const ks = Object.keys(sig[c] || {}); return `<tr data-code="${esc(c)}" ${sst.k === 'group' ? `data-g="${esc(get(c, 'group'))}"` : ''}>${editing ? dragCell() : ''}
      <td class="wname"><b>${esc(d[0] || c)}</b><small class="muted">${esc(c)}</small>${sst.k !== 'group' && d[8]?.[0] ? `<small class="muted wgrp">${esc(d[8][0])}</small>` : ''}${editing ? '' : `<div class="wev-m">${evc(c, true)}</div>`}</td>
      <td class="wpx ${cls(d[4])}"><b>${fmtPrice(d[3])}</b></td>
      <td class="wpx ${cls(d[4])}">${d[4] == null ? '-' : fmtSigned(d[4], fmtPrice)}</td>
      <td class="wpx ${cls(d[4])}">${pctTxt(d[5])}</td>
      ${editing ? '' : `<td class="evcell wevc">${evc(c)}</td><td class="sigs">${ks.length ? ks.map((k) => `<div class="sigd"><span class="sig">${esc(label(k))}</span><small>${esc(sig[c][k])}</small></div>`).join('') : '<span class="muted">—</span>'}</td>`}
      <td><button class="x" data-rm="${esc(c)}" aria-label="移除">✕</button></td></tr>`; };
  let body = '';
  if (sst.k === 'group') {
    const groups = [];
    for (const c of codes) { const g = get(c, 'group'); if (groups.at(-1)?.[0] !== g) groups.push([g, []]); groups.at(-1)[1].push(c); }
    body = groups.map(([g, cs]) => {
      const ps = cs.map((c) => data[c]?.[5]).filter((v) => v != null);
      const avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;
      return `<tr class="grp" data-group="${esc(g)}">${editing ? dragCell('拖曳整個族群') : ''}<td colspan="${NC - (editing ? 1 : 0)}"><b>${esc(g)}</b> <small class="muted">${cs.length} 檔・平均</small> <small class="${cls(avg)}">${pctTxt(avg)}</small></td></tr>${cs.map(row).join('')}`;
    }).join('');
  } else body = codes.map(row).join('');
  view.innerHTML = `<section class="card"><div class="card-h"><h3>自選股</h3><small class="muted">收盤 ${esc(ymd(date))}・${nSig} 檔出現警示訊號</small></div>
    ${watch.length ? `${sortBarHTML('wsort', WATCH_SORTS, sst, editing)}${editing ? `<p class="muted pad-s">按住 ⋮⋮ 拖曳，或用 ▲▼ 調整${sst.k === 'group' ? '；拖曳族群標題可移動整個族群，股票只能在同族群內移動' : ''}。</p>` : ''}
    <table class="tbl rank wtbl ${editing ? 'editing' : ''}"><thead><tr>${editing ? '<th></th>' : ''}<th>股票</th><th class="r">收盤</th><th class="r">漲跌</th><th class="r">漲跌幅</th>${editing ? '' : '<th class="wevc">近期重大訊息</th><th>警示訊號</th>'}<th></th></tr></thead><tbody>
    ${body}</tbody></table>`
    : '<div class="muted pad">尚無自選股。搜尋股票後點 ☆ 加入。</div>'}
    <details class="mt"><summary>警示訊號說明</summary>${Object.entries(FILTER_DESC).map(([k, v]) => `<p class="muted pad-s"><span class="sig">${esc(label(k))}</span> ${esc(v)}</p>`).join('')}</details></section>`;
  bindSortBar('wsort', WATCH_SORTS, sst, (next, act) => {
    if (act === 'toggle') watchEditing = !watchEditing; else { store.set('watchSort', next); watchEditing = false; renderSide(); }
    route();
  });
  const tb = $('.wtbl tbody');
  if (tb && editing) enableReorder(tb, {
    onRows: (cs) => { watch = reorderSubset(watch, cs); store.set('watch', watch); renderSide(); },
    onGroups: (gs) => { store.set('watchGroups', gs); renderSide(); },
  });
  view.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { e.stopPropagation(); toggleWatch(rm.dataset.rm); route(); return; }
    if (editing) return;
    const tr = e.target.closest('tr[data-code]'); if (tr) go('#/stock/' + tr.dataset.code);
  });
}

const FILTER_DESC = {
  sunset_d: '日級別日落：當日收盤跌破前一日低點，且收黑（收盤低於開盤）。',
  sunset_w: '週級別日落：本週目前收盤跌破前一週低點，且週 K 收黑（低於本週開盤）。',
  sunset_m: '月級別日落：本月目前收盤跌破前一個月低點，且月 K 收黑（低於本月開盤）。',
  ma20_down: '20 日均線向下（今日均線低於昨日），且收盤價在 20 日均線之下。',
  margin_drop: '融資使用率（融資餘額 ÷ 融資限額）較 5 個交易日前相對減少 10% 以上。',
  kd_dead: '日 KD（預設 9,3,3，可在技術分析的「⚙ 參數」調整）的 K 值（快線）今日由上往下跌破 D 值（慢線）：昨日 K ≥ D，今日 K < D。常視為短線轉弱訊號。',
  lightning: '前一日位於高檔（收盤在 5 日線上，且最高價創 5 日新高），收黑並留長上影線（上影線 ≥ 實體 2 倍且占全日振幅一半以上），成交量 ≥ 5 日均量 2 倍；今日收盤下跌。',
};

function upcoming(ev, code) {
  const { date: today } = tpeNow();
  const all = ev?.stocks?.[code] || [];
  const next = all.filter((e) => e[0] >= today).sort((a, b) => (a[0] > b[0] ? 1 : -1))[0];
  if (next || !isUS) return next || null;
  // 美股多半是已發生的申報：沒有未來事件時，顯示最近 14 天內最新的一筆
  return all.filter((e) => e[0] >= addDays(today, -14)).sort((a, b) => (a[0] < b[0] ? 1 : -1))[0] || null;
}
function evBadge(e) {
  const { date: today } = tpeNow();
  const [kn, kc] = EV_KIND[e[1]] || [e[1], ''];
  const left = dayDiff(today, e[0]);
  return `<span class="kind ${kc}" title="${esc(e[3] || '')}">${kn}</span> <small>${esc(md(e[0]))}（${left === 0 ? '今天' : left > 0 ? left + ' 天後' : -left + ' 天前'}）${esc(e[2] !== kn ? e[2] : '')}</small>`;
}

function eventsHTML(ev, highs, data, codes = watch, { general = true, empty = '近期沒有自選股的重大日程', past = 7 } = {}) {
  const { date: today } = tpeNow();
  const items = [];
  for (const c of codes) {
    for (const e of [...(ev?.stocks?.[c] || []), ...(highs[c] || [])]) items.push({ date: e[0], kind: e[1], title: e[2], detail: e[3], code: c, name: data?.[c]?.[0] || c });
  }
  if (general) for (const g of ev?.general || []) items.push({ date: g[0], kind: g[1], title: g[2], detail: g[3] });
  const lo = addDays(today, -past), loFund = addDays(today, -30), hi = addDays(today, 90);
  const list = items.filter((x) => x.date >= (FUND_KINDS.has(x.kind) ? loFund : lo) && x.date <= hi).sort((a, b) => (a.date === b.date ? (a.code || '').localeCompare(b.code || '') : a.date > b.date ? 1 : -1));
  if (!list.length) return `<div class="muted pad">${empty}</div>`;
  return `<div class="evlist">${list.map((x) => {
    const left = dayDiff(today, x.date);
    const [kn, kc] = EV_KIND[x.kind] || [x.kind, ''];
    const when = left === 0 ? '<b class="accent">今天</b>' : left > 0 ? `${left} 天後` : `${-left} 天前`;
    return `<div class="ev ${left < 0 ? 'past' : ''}"><div class="evd"><b>${md(x.date)}</b><small>週${wd(x.date)}・${when}</small></div>
      <span class="kind ${kc}">${kn}</span><div class="evt">${x.code ? `<a href="#/stock/${esc(x.code)}"><b>${esc(x.name)}</b> <span class="muted">${esc(x.code)}</span></a>　` : ''}${esc(x.title)}
      ${x.detail ? `<small class="muted">${esc(x.detail)}</small>` : ''}</div></div>`;
  }).join('')}</div>
  <p class="muted pad-s">${isUS ? '來源：SEC 申報（8-K 重大事件、增資發行、Form 144、13D／13G、財報）、Form 4 內部人交易、IPO 日期推估的解禁日；已發生的事件顯示近 30 天；創新高依收盤價計算（近 5 個交易日）。' : '來源：證交所／櫃買中心除權除息預告表、公開資訊觀測站法說會、股東會與重大訊息；籌資公告顯示近 30 天；創新高依收盤價計算（近 5 個交易日）。'}</p>`;
}


// ---------------- 設定：跨裝置同步 ----------------
// 右上角狀態：資料更新時間＋同步狀態（圓點顏色）合併成一顆；版本號放在提示與設定頁
let dataInfo = { text: '…', tip: '', live: false };
function syncBadge() {
  const b = $('#mode');
  if (!b) return;
  const st = sync.getStatus();
  const map = { off: ['未同步', 'off'], idle: ['已連線', 'ok'], syncing: ['同步中…', 'busy'], ok: ['已同步', 'ok'], error: ['同步失敗', 'err'] };
  const [t, c] = map[st.state] || map.off;
  b.className = `badge st ${dataInfo.live ? 'live' : ''}`;
  b.dataset.sync = c;
  $('#mode-t').innerHTML = `<b>v${APP_VERSION}</b><span class="st-d">${esc(dataInfo.text)}</span>`;
  const syncTip = st.msg || (st.at ? '上次同步 ' + new Date(st.at).toLocaleString('zh-TW') : '');
  b.title = [`知富寶 v${APP_VERSION}`, dataInfo.tip, `同步：${t}${syncTip ? '（' + syncTip + '）' : ''}`].filter(Boolean).join('\n');
  b.setAttribute('aria-label', `${dataInfo.text}，${t}，前往設定`);
}

function renderSettings() {
  const cfg = sync.getConfig();
  const st = sync.getStatus();
  view.innerHTML = `${installHTML()}<section class="card"><div class="card-h"><h3>技術指標參數</h3><small class="muted">均線、布林、KD、MACD、RSI、乖離率、威廉 %R、DMI、均量</small></div>
      <p class="muted" id="prm-sum">${esc(paramSummary(getParams(store)))}</p>
      <div class="toolbar"><button class="btn" id="prm-open">⚙ 調整參數</button></div></section>
    <section class="card"><div class="card-h"><h3>跨裝置同步</h3><small class="muted">自選股、資產紀錄、指標參數、副圖選擇、選股條件、提醒狀態</small></div>
    ${cfg ? `<div class="sync-on"><p>已連線到私人儲存庫 <b>${esc(cfg.owner)}/${esc(cfg.repo)}</b></p>
        <p class="muted" id="sync-st"></p>
        <div class="toolbar"><button class="btn primary" id="sync-now">立即同步</button><button class="btn ghost" id="sync-off">中斷連線並移除金鑰</button></div>
        <p class="muted pad-s">中斷連線只會移除這台裝置上的金鑰，雲端的同步檔案和這台裝置現有的設定都會保留。</p></div>`
    : `<p class="muted">設定存在你自己的 <b>私人</b> GitHub 儲存庫裡。每台裝置第一次輸入下面三個資料，之後就會自動同步；更新網站版本也不會影響。</p>
      <ol class="steps">
        <li>建立私人儲存庫：打開 <a href="https://github.com/new" target="_blank" rel="noopener">github.com/new</a>，名稱填 <code>twstock-data</code>，選 <b>Private</b>，按 Create repository。</li>
        <li>建立存取金鑰：打開 <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a>
          <ul><li>Token name 隨意（例如 twstock 同步）；Expiration 選最長的期限。</li>
          <li>Repository access 選 <b>Only select repositories</b>，只勾 <code>twstock-data</code>。</li>
          <li>Permissions → Repository permissions → <b>Contents</b> 選 <b>Read and write</b>。</li>
          <li>按 Generate token，複製產生的金鑰（只會顯示一次）。</li></ul></li>
        <li>在下面填入你的 GitHub 帳號、儲存庫名稱和金鑰，按「連線」。其他裝置重複第 3 步即可。</li>
      </ol>
      <form id="sync-form" class="form" autocomplete="off">
        <label>GitHub 帳號<input id="sf-owner" required placeholder="例如 yourname" autocapitalize="off" spellcheck="false"></label>
        <label>私人儲存庫名稱<input id="sf-repo" required value="twstock-data" autocapitalize="off" spellcheck="false"></label>
        <label>存取金鑰<input id="sf-token" type="password" required placeholder="github_pat_…" autocomplete="off" spellcheck="false"></label>
        <button class="btn primary" type="submit">連線</button>
        <p class="muted pad-s" id="sync-st"></p>
      </form>
      <p class="muted pad-s">第一台連線的裝置會把目前的自選股上傳；之後其他裝置連線時，會改用雲端這份。金鑰只存在這台裝置的瀏覽器裡，只能讀寫你勾選的那一個儲存庫；到期前 GitHub 會寄信提醒，屆時重新產生並在各裝置輸入即可。</p>`}
    </section>
    <section class="card"><div class="card-h"><h3>美股資料</h3><small class="muted">全美股收盤資料，存在你的私人儲存庫</small></div>
      <p>${!cfg ? '尚未連接跨裝置同步：美股資料存在同步用的私人儲存庫，請先完成上方的「跨裝置同步」。'
        : isUS && usDataError() ? `目前讀不到美股資料：${esc(usDataError().message)}` : isUS && !demoMode() ? '已讀到你私人儲存庫裡的美股資料 👍' : '切到上方「美股」即可查看。'}</p>
      <ol class="install-steps"><li>到 <a href="https://massive.com" target="_blank" rel="noopener">massive.com</a> 註冊免費帳號，複製 API 金鑰</li>
        <li>在同步用的私人儲存庫 Settings → Secrets and variables → Actions 新增 <code>MASSIVE_API_KEY</code></li>
        <li>把 twstock 裡 <code>us-private-repo/.github/workflows/us-data.yml</code> 放到私人儲存庫的同一個路徑</li>
        <li>私人儲存庫 Actions →「美股資料更新」→ Run workflow（第一次 days 填 250）</li>
        <li>同步金鑰的權限要能讀私人儲存庫的內容（Contents），之後每天台北時間 14:30 自動更新</li></ol>
      <p class="muted pad-s">Massive 免費方案是個人授權，資料只能自己看，所以美股不放在公開網站。詳細步驟見 README「美股設定」。</p></section>
    <section class="card"><div class="card-h"><h3>匯出／匯入</h3><small class="muted">備份，或不連 GitHub 也能手動搬移到另一台裝置</small></div>
      <h4>匯出</h4>
      <div class="toolbar"><button class="btn primary" id="bk-file">下載備份檔</button><button class="btn" id="bk-copy">複製備份代碼</button></div>
      <h4>匯入</h4>
      <div class="toolbar"><label class="btn filebtn">選擇備份檔<input type="file" id="bk-upload" accept=".json,application/json" hidden></label></div>
      <textarea id="bk-code" rows="3" placeholder="或把備份代碼貼在這裡" spellcheck="false"></textarea>
      <div class="toolbar"><button class="btn" id="bk-import">匯入代碼</button></div>
      <p class="muted pad-s" id="bk-msg"></p>
      <p class="muted pad-s">備份包含自選股、資產紀錄、副圖選擇、選股條件等所有資料，不含 GitHub 金鑰。舊版網站匯出的備份，匯入時會自動轉成新版格式；匯入的設定會覆蓋這台裝置上的同名設定，若已連線同步也會一併上傳。</p></section>`;
  const showSt = (x) => {
    const el = $('#sync-st'); if (!el) return;
    el.className = x.state === 'error' ? 'pad-s err' : 'muted pad-s';
    el.textContent = x.state === 'error' ? x.msg : x.state === 'syncing' ? '同步中…' : x.at ? `上次同步：${new Date(x.at).toLocaleString('zh-TW')}` : '';
  };
  showSt(st);
  cleanup.push(sync.onStatus(showSt));
  const after = (m) => { if (m?.changedLocal) { watch = store.get('watch', watch); renderSide(); } };
  if (cfg) {
    $('#sync-now').onclick = () => sync.syncNow().then(after).catch(() => {});
    $('#sync-off').onclick = () => { sync.disconnect(); renderSettings(); };
  } else {
    $('#sync-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button'); btn.disabled = true;
      $('#sync-st').className = 'muted pad-s'; $('#sync-st').textContent = '連線中…';
      try {
        after(await sync.connect({ owner: $('#sf-owner').value, repo: $('#sf-repo').value, token: $('#sf-token').value }));
        renderSettings();
      } catch (err) {
        $('#sync-st').className = 'pad-s err'; $('#sync-st').textContent = err.message; btn.disabled = false;
      }
    });
  }
  const msg = (t, err) => { const el = $('#bk-msg'); el.textContent = t; el.className = err ? 'pad-s err' : 'muted pad-s'; };
  const doImport = (text) => {
    try {
      const n = sync.importText(text);
      watch = store.get('watch', watch);
      renderSide();
      msg(`已匯入 ${n} 項設定`);
    } catch { msg('備份內容格式不正確，請確認是本網站匯出的備份檔或代碼', true); }
  };
  $('#pwa-install')?.addEventListener('click', async () => { installEvt.prompt(); await installEvt.userChoice.catch(() => null); installEvt = null; route(); });
  $('#prm-open').onclick = () => openParams(store, (p) => ($('#prm-sum').textContent = paramSummary(p)));
  $('#bk-file').onclick = () => {
    const d = new Date();
    const name = `twstock-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(sync.backupObject(), null, 1)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    msg(`已下載 ${name}（若沒有出現下載，請改用「複製備份代碼」）`);
  };
  $('#bk-copy').onclick = async () => {
    const code = sync.exportCode();
    $('#bk-code').value = code;
    try { await navigator.clipboard.writeText(code); msg('備份代碼已複製'); } catch { msg('已放進下方文字框，請手動複製'); }
  };
  $('#bk-upload').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (f) doImport(await f.text());
    e.target.value = '';
  };
  $('#bk-import').onclick = () => doImport($('#bk-code').value);
}

// ---------------- 路由 ----------------
// 上一頁：在站內有瀏覽紀錄就回上一頁並還原捲動位置，否則回大盤
let navDepth = 0, restoreNext = false, lastHash = location.hash;
const scrollPos = {};
// 在個股頁裡點到任何個股連結（換分頁、側欄自選、族群成分股…）都不另外留瀏覽紀錄：「返回」直接離開個股
const stockOf = (h) => (h.match(/^#\/stock\/([^/]+)/) || [])[1]?.toUpperCase();
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/stock/"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  const h = a.getAttribute('href');
  if (!stockOf(location.hash) || h === location.hash) return;
  e.preventDefault();
  replacing = true;
  location.replace(h);
});
function goBack() {
  if (navDepth > 1) { restoreNext = true; navDepth -= 2; history.back(); } else go('#/market');
}

function route() {
  cleanup.forEach((f) => { try { f(); } catch { /* ignore */ } });
  cleanup = [];
  scrollPos[lastHash] = window.scrollY;
  lastHash = location.hash;
  if (replacing) replacing = false; else navDepth++;
  const fresh = view.cloneNode(false); // 換掉容器以移除上一頁綁定的事件
  view.replaceWith(fresh);
  view = fresh;
  document.querySelector('.modal')?.remove();
  const [, name = 'market', arg, sub] = location.hash.split('/');
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === name));
  const restore = restoreNext ? scrollPos[location.hash] : null;
  restoreNext = false;
  window.scrollTo(0, 0);
  let p;
  if (name === 'stock' && arg) p = renderStock(arg, sub);
  else if (name === 'screener') p = renderScreener(arg);
  else if (name === 'watch') p = renderWatch();
  else if (name === 'tag' && arg) p = renderTag(arg);
  else if (name === 'settings') p = renderSettings();
  else if (name === 'assets') p = renderAssets({ view, store, cleanup, rerender: () => route(), go }, arg);
  else p = renderMarket();
  if (name !== 'stock') renderSide();
  if (restore) Promise.resolve(p).then(() => setTimeout(() => window.scrollTo(0, restore), 50));
}

// ---------------- PWA：加入主畫面、離線、改版提示 ----------------
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (location.hash.startsWith('#/settings')) route(); });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function setupPWA() {
  // 預覽環境（嵌入框、示範資料）不啟用，避免快取到示範畫面；本機測試可加 ?sw=1
  const force = new URLSearchParams(location.search).has('sw');
  if (!('serviceWorker' in navigator) || window.top !== window || (!force && (demoMode() || location.protocol !== 'https:'))) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || document.querySelector('.update-toast')) return;
    const t = document.createElement('div');
    t.className = 'update-toast';
    t.innerHTML = '知富寶已更新到新版本 <button class="btn primary">重新整理</button>';
    t.querySelector('button').onclick = () => location.reload();
    document.body.appendChild(t);
  });
}

function installHTML() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let body;
  if (isStandalone()) body = '<p>已經是從主畫面開啟的 App 模式 👍</p>';
  else if (installEvt) body = '<p class="muted">安裝後會出現在主畫面／應用程式清單，開啟時沒有瀏覽器網址列，就像一般 App。</p><div class="toolbar"><button class="btn primary" id="pwa-install">安裝知富寶</button></div>';
  else if (ios) body = '<ol class="install-steps"><li>用 <b>Safari</b> 打開這個網站（其他瀏覽器在 iPhone 上可能沒有這個選項）</li><li>點畫面下方的 <b>分享</b> 按鈕（方框加向上箭頭）</li><li>往下滑，選 <b>加入主畫面</b>，再按右上角 <b>加入</b></li></ol>';
  else body = '<ol class="install-steps"><li>Android：用 Chrome 打開，點右上角 <b>⋮</b> → <b>加到主畫面</b>（或「安裝應用程式」）</li><li>電腦：Chrome／Edge 網址列右側的 <b>安裝</b> 圖示</li></ol>';
  return `<section class="card"><div class="card-h"><h3>安裝到手機主畫面</h3><small class="muted">像 App 一樣開啟，沒網路時也能看上次的資料</small></div>${body}</section>`;
}

// 台股／美股切換：存在 'mkt'（會同步），切換後重新載入，各頁改用該市場的資料與自選、資產
function setupMarket() {
  if (isUS) { const f = document.querySelector('.foot'); if (f) f.innerHTML = '資料來源：Massive（收盤、配息、分割、SEC 申報索引、內部人交易、放空資料，個人授權僅供自己使用）、美國證管會 SEC EDGAR（產業代碼、財報數字、13F 機構持股、Form 144）。每日盤後更新，僅供參考，不構成投資建議。圖表使用 <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView</a> Lightweight Charts。'; }
  const seg = $('#mkt-seg');
  seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === MKT));
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-m]');
    if (!b || b.dataset.m === MKT) return;
    store.set('mkt', b.dataset.m);
    const [, name = 'market'] = location.hash.split('/');
    location.hash = ['screener', 'watch', 'assets', 'settings'].includes(name) ? `#/${name}` : '#/market';
    location.reload();
  });
  document.body.classList.toggle('us', isUS);
  if (isUS) {
    $('#search').placeholder = '輸入代號或名稱，例如 AAPL、NVDA';
    $('.side-h').firstChild.textContent = '美股自選 ';
  }
}

async function init() {
  setupMarket();
  setupSearch();
  const meta = await getMeta();
  if (isUS && usDataError() && !demoMode()) {
    const b = $('#us-banner');
    b.innerHTML = `${esc(usDataError().message)}。<a href="#/settings">前往設定</a>`;
    b.hidden = false;
  }
  // 最新資料更新時間（和同步狀態合併顯示在右上角）
  if (demoMode()) {
    dataInfo = { text: '示範資料', tip: '目前顯示示範資料', live: false };
    $('#demo-banner').hidden = false;
    if (isUS) $('#demo-banner').innerHTML = '目前顯示的是<b>美股示範資料</b>（隨機產生，不代表真實行情）。完成美股設定後，會改用你私人儲存庫裡的真實收盤資料。';
  } else if (isUS && usDataError()) {
    dataInfo = { text: '美股未設定', tip: usDataError().message, live: false };
  } else {
    const u = (meta.updated || '').replace('T', ' ').slice(5, 16).replace('-', '/');
    dataInfo = { text: `${u} 更新`, tip: `資料日期 ${ymd(meta.latest)}，更新時間 ${ymd(meta.updated).replace('T', ' ')}`, live: true };
  }
  syncBadge();
  window.addEventListener('hashchange', route);
  route();
  setupPWA();
  if (!isUS) popupAlerts().catch(() => {});
  // 跨裝置同步：開啟時、以及切回這個分頁時（間隔至少 30 秒）從雲端拉最新設定
  syncBadge();
  sync.onStatus(syncBadge);
  const pullRemote = () => sync.syncNow().then((m) => {
    if (m?.changedLocal) { watch = store.get('watch', watch); if (!location.hash.startsWith('#/settings')) route(); else renderSide(); }
  }).catch(() => {});
  if (sync.getConfig()) pullRemote();
  let lastPull = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && sync.getConfig() && Date.now() - lastPull > 30000) { lastPull = Date.now(); pullRemote(); }
  });
}

init();
