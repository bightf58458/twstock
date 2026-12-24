// 美股個股：籌碼、基本面、重大訊息（資料來自私人儲存庫 us/extra/<代號>.json）
import { chartOptions } from './chart.js';
import { cls, esc, fmtNum, fmtPrice, ymd } from './format.js';

const LWC = window.LightweightCharts;
const $ = (s, el = document) => el.querySelector(s);

// 金額：$1.23B／$45.6M／$12.3K
export const usd = (v, d = 2) => {
  if (v == null || Number.isNaN(v)) return '-';
  const a = Math.abs(v), sg = v < 0 ? '-' : '';
  if (a >= 1e12) return `${sg}$${(a / 1e12).toFixed(d)}T`;
  if (a >= 1e9) return `${sg}$${(a / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `${sg}$${(a / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `${sg}$${(a / 1e3).toFixed(1)}K`;
  return `${sg}$${a.toFixed(a < 10 ? 2 : 0)}`;
};
const shares = (v) => (v == null ? '-' : Math.abs(v) >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e4 ? `${(v / 1e3).toFixed(1)}K` : Math.round(v).toLocaleString('en-US'));
const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`);
const sp = (v, d = 1) => `<span class="${cls(v)}">${pct(v, d)}</span>`;
const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);

export const TCODE = { P: ['公開市場買進', 'up'], S: ['公開市場賣出', 'down'], A: ['獲配股票', ''], M: ['執行選擇權', ''], F: ['繳稅扣股', ''],
  G: ['贈與', ''], D: ['賣回公司', ''], C: ['轉換', ''], X: ['執行權證', ''], J: ['其他', ''], W: ['繼承', ''], I: ['自主交易', ''] };

const noData = (what) => `<section class="card"><div class="muted pad">還沒有這檔股票的${what}資料。
  <small>美股資料每天在你的私人儲存庫更新；第一次執行時財報與申報資料會分幾天補齊（自選與持股優先）。ETF 沒有財報與內部人資料。</small></div></section>`;

// ---------------- 籌碼 ----------------
export function renderChipsUS(s, body, ex, reg) {
  if (!ex || !(ex.ins?.length || ex.si?.length || ex.inst?.length || ex.sv?.length)) { body.innerHTML = noData('籌碼'); return; }
  const so = ex.fund?.so;
  const lo90 = addDays(today(), -90);
  const ins = ex.ins || [];
  const pub = ins.filter((i) => i[0] >= lo90 && (i[3] === 'P' || i[3] === 'S'));
  const buy = pub.filter((i) => i[3] === 'P'), sell = pub.filter((i) => i[3] === 'S');
  const val = (xs) => xs.reduce((t, i) => t + (i[4] || 0) * (i[5] || 0), 0);
  const net = val(buy) - val(sell);
  const si = ex.si || [], s1 = si.at(-1), s0 = si.at(-2);
  const sv = ex.sv || [], sv20 = sv.slice(-20);
  const svAvg = sv20.length ? sv20.reduce((t, x) => t + (x[1] || 0), 0) / sv20.length : null;
  const inst = ex.inst || [], i1 = inst.at(-1), i0 = inst.at(-2);
  body.innerHTML = `<section class="card"><div class="card-h"><h3>籌碼概況</h3><small class="muted">內部人：Form 4・放空：FINRA・機構：13F</small></div>
    <div class="stats">
      <div class="stat"><small>內部人近 90 天淨買賣</small><b class="${cls(net)}">${pub.length ? usd(net) : '—'}</b>
        <div class="kv"><span>買進 <b class="up">${new Set(buy.map((i) => i[1])).size}</b> 人 ${usd(val(buy))}</span><span>賣出 <b class="down">${new Set(sell.map((i) => i[1])).size}</b> 人 ${usd(val(sell))}</span></div></div>
      <div class="stat"><small>放空股數 <span class="muted">${s1 ? ymd(s1[0]) : ''}</span></small><b>${s1 ? shares(s1[1]) : '-'}</b>
        <div class="kv">${so && s1 ? `<span>佔流通股 <b>${(s1[1] / so * 100).toFixed(2)}%</b></span>` : ''}<span>回補天數 <b>${s1?.[2] ?? '-'}</b></span>
        ${s0 && s1 ? `<span>較上期 ${sp((s1[1] - s0[1]) / s0[1] * 100)}</span>` : ''}</div></div>
      <div class="stat"><small>每日放空比例</small><b>${sv.length ? sv.at(-1)[1].toFixed(1) + '%' : '-'}</b>
        <div class="kv"><span>20 日平均 <b>${svAvg != null ? svAvg.toFixed(1) + '%' : '-'}</b></span></div></div>
      <div class="stat"><small>機構持股 <span class="muted">${i1 ? ymd(i1[0]) + ' 季' : ''}</span></small><b>${i1 ? `${i1[1].toLocaleString()} 家` : '-'}</b>
        <div class="kv">${i1 ? `<span>${shares(i1[2])} 股${so ? `（${(i1[2] / so * 100).toFixed(1)}%）` : ''}</span>` : ''}
        ${i0 && i1 ? `<span>季增 ${sp((i1[2] - i0[2]) / i0[2] * 100)}</span>` : ''}</div></div>
    </div></section>
    <section class="card"><div class="chips" id="uc-tabs"><button data-k="ins" class="on">內部人交易</button><button data-k="short">放空</button><button data-k="inst">機構持股</button>${ex.f144?.length ? '<button data-k="f144">預計賣股（144）</button>' : ''}</div><div id="uc-body"></div></section>`;
  const views = {
    ins: () => {
      const only = $('#uc-only')?.checked ?? true;
      const xs = ins.filter((i) => !only || i[3] === 'P' || i[3] === 'S').slice(0, 150);
      return `<label class="chk pad-s"><input type="checkbox" id="uc-only" ${only ? 'checked' : ''}> 只看公開市場買賣（排除獲配、選擇權、繳稅扣股）</label>
        <div class="scroll"><table class="tbl ustbl"><thead><tr><th>交易日</th><th>姓名／職稱</th><th>類型</th><th>股數</th><th>價格</th><th>金額</th><th>交易後持股</th></tr></thead><tbody>
        ${xs.map((i) => { const [tn, tc] = TCODE[i[3]] || [i[3], '']; const amt = (i[4] || 0) * (i[5] || 0);
          return `<tr><td>${esc(ymd(i[0]))}</td><td><b>${esc(i[1])}</b><small class="muted">${esc(i[2] || '')}</small></td><td class="${tc}">${tn}</td>
          <td class="${i[6] === 'D' ? 'down' : 'up'}">${i[6] === 'D' ? '-' : '+'}${shares(i[4])}</td><td>${i[5] ? fmtPrice(i[5]) : '-'}</td><td>${amt ? usd(amt) : '-'}</td><td>${shares(i[7])}</td></tr>`; }).join('')
          || '<tr><td colspan="7" class="muted">近一年沒有符合的內部人交易</td></tr>'}</tbody></table></div>
        <p class="muted pad-s">來源：SEC Form 4（交易後 2 個工作天內申報）。內部人＝董事、主管與持股 10% 以上的股東；「公開市場買賣」最能反映內部人對股價的看法，獲配股票與繳稅扣股通常是例行性的。</p>`;
    },
    short: () => `<div class="legend" id="uc-leg"></div><div class="chart chart-fund" id="uc-chart"></div>
      <div class="scroll"><table class="tbl"><thead><tr><th>結算日</th><th>放空股數</th><th>較上期</th><th>佔流通股</th><th>回補天數</th></tr></thead><tbody>
      ${[...si].reverse().slice(0, 12).map((x, i, a) => { const p = a[i + 1]; return `<tr><td>${esc(ymd(x[0]))}</td><td>${shares(x[1])}</td><td>${p ? sp((x[1] - p[1]) / p[1] * 100) : '-'}</td><td>${so ? (x[1] / so * 100).toFixed(2) + '%' : '-'}</td><td>${x[2] ?? '-'}</td></tr>`; }).join('')
        || '<tr><td colspan="5" class="muted">尚無放空股數資料</td></tr>'}</tbody></table></div>
      <p class="muted pad-s">放空股數每月公布兩次（15 日與月底結算，約兩週後公布）；回補天數＝放空股數 ÷ 平均日成交量。每日放空比例只含場外交易（FINRA），僅供參考趨勢。</p>`,
    inst: () => `<div class="scroll"><table class="tbl"><thead><tr><th>季別</th><th>機構家數</th><th>持股股數</th><th>佔流通股</th><th>季增減</th><th>市值</th></tr></thead><tbody>
      ${[...inst].reverse().map((x, i, a) => { const p = a[i + 1]; return `<tr><td>${esc(ymd(x[0]))}</td><td>${x[1].toLocaleString()}${p ? ` <small class="${cls(x[1] - p[1])}">${x[1] - p[1] > 0 ? '+' : ''}${x[1] - p[1]}</small>` : ''}</td>
        <td>${shares(x[2])}</td><td>${so ? (x[2] / so * 100).toFixed(1) + '%' : '-'}</td><td>${p ? sp((x[2] - p[2]) / p[2] * 100) : '-'}</td><td>${usd(x[3])}</td></tr>`; }).join('')
        || '<tr><td colspan="6" class="muted">尚無 13F 資料（每季公布，資料集逐季補齊）</td></tr>'}</tbody></table></div>
      <p class="muted pad-s">來源：SEC 13F 季資料集。管理資產 1 億美元以上的機構每季申報持股，季末後 45 天內公布，所以會落後一季左右。持股比例以最新流通股數估算。</p>`,
    f144: () => `<div class="scroll"><table class="tbl"><thead><tr><th>申報日</th><th>申報人</th><th>預計賣出股數</th><th>市值</th><th>預計賣出日</th></tr></thead><tbody>
      ${ex.f144.map((x) => `<tr><td>${esc(ymd(x[0]))}</td><td>${esc(x[1] || '-')}</td><td>${shares(x[2])}</td><td>${usd(x[3])}</td><td>${esc(ymd(x[4] || '-'))}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted pad-s">Form 144：內部人（或關係人）打算出售受限制股票前要先申報，可視為賣壓預告；實際有沒有賣、賣多少，要看之後的 Form 4。</p>`,
  };
  let cur = 'ins';
  const show = (k) => {
    cur = k;
    $('#uc-body').innerHTML = views[k]();
    if (k === 'short') drawShort(si, sv, so, reg);
  };
  show('ins');
  $('#uc-tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#uc-tabs .on')?.classList.remove('on'); b.classList.add('on'); show(b.dataset.k); });
  $('#uc-body').addEventListener('change', (e) => { if (e.target.id === 'uc-only' && cur === 'ins') show('ins'); });
}

function drawShort(si, sv, so, reg) {
  const el = $('#uc-chart');
  if (!el || (!si.length && !sv.length)) { if (el) el.remove(); return; }
  const ch = LWC.createChart(el, chartOptions({ leftPriceScale: { visible: true, borderColor: 'transparent' }, handleScroll: false, handleScale: false }));
  reg(() => ch.remove());
  const bars = ch.addHistogramSeries({ priceScaleId: 'left', color: 'rgba(239,68,68,.55)', priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'custom', formatter: (v) => shares(v) } });
  bars.setData(si.map((x) => ({ time: x[0], value: x[1] })));
  const line = ch.addLineSeries({ color: '#f5a524', lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) + '%' } });
  line.setData(sv.map((x) => ({ time: x[0], value: x[1] })));
  ch.timeScale().fitContent();
  $('#uc-leg').innerHTML = `<span><i class="dot" style="background:rgba(239,68,68,.8)"></i>放空股數（左軸，每月兩次）</span><span><i class="dot" style="background:#f5a524"></i>每日放空比例（右軸）</span>`;
}

// ---------------- 基本面 ----------------
const FCOL = { end: 0, rev: 1, gp: 2, op: 3, ni: 4, eps: 5, ocf: 6, capex: 7, assets: 8, liab: 9, equity: 10, cash: 11 };
function rowsOf(t) {
  return (t || []).map((r) => {
    const o = Object.fromEntries(Object.entries(FCOL).map(([k, i]) => [k, r[i]]));
    o.gm = o.rev && o.gp != null ? (o.gp / o.rev) * 100 : null;
    o.om = o.rev && o.op != null ? (o.op / o.rev) * 100 : null;
    o.nm = o.rev && o.ni != null ? (o.ni / o.rev) * 100 : null;
    o.fcf = o.ocf != null ? o.ocf - (o.capex || 0) : null;
    o.dr = o.assets && o.liab != null ? (o.liab / o.assets) * 100 : null;
    return o;
  });
}
// 季別：依季末月份換成日曆季（公司會計年度可能不同，例如 Apple 的 9 月底是會計年度第四季）
const qName = (end) => `${end.slice(0, 4)} Q${Math.ceil(+end.slice(5, 7) / 3)}`;
const qLabel = (end) => { const m = +end.slice(5, 7); return `${end.slice(0, 4)}/${String(m).padStart(2, '0')}`; };

export function renderFundUS(s, body, ex, reg) {
  const f = ex?.fund;
  if (!f || !(f.q?.length || f.a?.length)) { body.innerHTML = noData('財報'); return; }
  const Q = rowsOf(f.q), A = rowsOf(f.a);
  const yoy = (xs, i, k, back) => (i - back >= 0 && xs[i - back][k] && xs[i][k] != null ? ((xs[i][k] - xs[i - back][k]) / Math.abs(xs[i - back][k])) * 100 : null);
  const close = s._rows.at(-1)?.close;
  const last4 = Q.slice(-4);
  const ttm = last4.length === 4 && last4.every((x) => x.eps != null) ? last4.reduce((t, x) => t + x.eps, 0) : (A.at(-1)?.eps ?? null);
  const L = Q.at(-1) || A.at(-1);
  const li = Q.length - 1;
  const cur = f.cur && f.cur !== 'USD' ? `（財報幣別 ${esc(f.cur)}）` : '';
  const mcap = f.so && close ? f.so * close : null;
  const isQ = L === Q.at(-1);
  const per = (e) => (isQ ? qName(e) : `${e.slice(0, 4)} 年度`);
  const ttmLbl = last4.length === 4 && last4.every((x) => x.eps != null) ? `${qName(last4[0].end)}～${qName(last4[3].end)}` : A.at(-1) ? `${A.at(-1).end.slice(0, 4)} 年度` : '';
  const pctTxt = (v) => (v != null ? v.toFixed(1) + '%' : '-');
  body.innerHTML = `<section class="card"><div class="card-h"><h3>估值與獲利</h3><small class="muted">最新財報：${esc(per(L.end))}（季末 ${esc(ymd(L.end))}）${cur}</small></div>
    <div class="stats">
      <div class="stat"><small>本益比 <span class="muted">股價 ÷ 近四季 EPS</span></small><b>${ttm > 0 && close && !cur ? fmtNum(close / ttm, 1) : '-'}</b>
        <div class="kv"><span>近四季 EPS <b class="${cls(ttm)}">${ttm != null ? fmtNum(ttm, 2) : '-'}</b></span><span class="muted">${esc(ttmLbl)}</span></div></div>
      <div class="stat"><small>市值</small><b>${mcap ? usd(mcap) : '-'}</b><div class="kv"><span>流通股 ${shares(f.so)}</span>${f.so_date ? `<span class="muted">股數截至 ${esc(ymd(f.so_date))}</span>` : ''}</div></div>
      <div class="stat"><small>營收 <span class="muted">${esc(per(L.end))}</span></small><b>${usd(L.rev)}</b>
        <div class="kv">${isQ ? `<span>年增 ${sp(yoy(Q, li, 'rev', 4))}</span><span>季增 ${sp(yoy(Q, li, 'rev', 1))}</span>` : `<span>年增 ${sp(yoy(A, A.length - 1, 'rev', 1))}</span>`}</div></div>
      <div class="stat stat-3"><small>三率 <span class="muted">${esc(per(L.end))}</span></small>
        <div class="r3"><span>毛利率</span><b>${pctTxt(L.gm)}</b><span>營益率</span><b>${pctTxt(L.om)}</b><span>淨利率</span><b>${pctTxt(L.nm)}</b></div></div>
      <div class="stat"><small>負債比 <span class="muted">${esc(ymd(L.end))}</span></small><b>${pctTxt(L.dr)}</b><div class="kv"><span>現金 ${usd(L.cash)}</span></div></div>
    </div></section>
    <section class="card"><div class="card-h"><h3>財報趨勢</h3><div class="seg" id="uf-per"><button data-k="q" class="${Q.length ? 'on' : ''}">季</button><button data-k="a" class="${Q.length ? '' : 'on'}">年</button></div></div>
      <div class="legend" id="uf-leg"></div><div class="chart chart-fund" id="uf-chart"></div><div id="uf-tbl"></div>
      <p class="muted pad-s">來源：SEC 財報結構化數字（XBRL）。美股公布季報，沒有月營收；第四季數字以全年減前三季推算，現金流量以年初累計數相減得到單季。自由現金流＝營業現金流－資本支出。</p></section>
    <section class="card"><div class="card-h"><h3>本益比河流圖</h3><small class="muted">以近四季 EPS 乘上不同倍數（財報季末 45 天後生效）</small></div><div class="legend" id="ur-leg"></div><div class="chart chart-fund" id="ur-chart"></div></section>`;
  let ch = null;
  const draw = (per) => {
    const X = per === 'q' ? Q : A, back = per === 'q' ? 4 : 1;
    ch?.remove();
    ch = LWC.createChart($('#uf-chart'), chartOptions({ leftPriceScale: { visible: true, borderColor: 'transparent' }, handleScroll: false, handleScale: false }));
    reg(() => ch?.remove());
    const bars = ch.addHistogramSeries({ priceScaleId: 'left', color: 'rgba(59,130,246,.6)', priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'custom', formatter: (v) => usd(v, 1) } });
    bars.setData(X.filter((x) => x.rev != null).map((x) => ({ time: x.end, value: x.rev })));
    const gm = ch.addLineSeries({ color: '#f5a524', lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) + '%' } });
    gm.setData(X.filter((x) => x.gm != null).map((x) => ({ time: x.end, value: +x.gm.toFixed(2) })));
    const om = ch.addLineSeries({ color: '#22c55e', lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(1) + '%' } });
    om.setData(X.filter((x) => x.om != null).map((x) => ({ time: x.end, value: +x.om.toFixed(2) })));
    ch.timeScale().fitContent();
    $('#uf-leg').innerHTML = '<span><i class="dot" style="background:rgba(59,130,246,.8)"></i>營收（左軸）</span><span><i class="dot" style="background:#f5a524"></i>毛利率</span><span><i class="dot" style="background:#22c55e"></i>營益率</span>';
    const td = (v, f) => (v == null ? '<td>-</td>' : `<td class="${cls(v)}">${f(v)}</td>`);
    $('#uf-tbl').innerHTML = `<div class="scroll"><table class="tbl"><thead><tr><th>${per === 'q' ? '季別' : '年度'}</th><th>營收</th><th>年增</th><th>毛利率</th><th>營益率</th><th>淨利率</th><th>EPS</th><th>營業現金流</th><th>自由現金流</th><th>負債比</th></tr></thead><tbody>
      ${X.map((x, i) => `<tr><td>${per === 'q' ? qName(x.end) : x.end.slice(0, 4) + ' 年度'}</td><td>${usd(x.rev)}</td>${td(yoy(X, i, 'rev', back), (v) => pct(v))}
        <td>${x.gm != null ? x.gm.toFixed(1) + '%' : '-'}</td><td>${x.om != null ? x.om.toFixed(1) + '%' : '-'}</td><td>${x.nm != null ? x.nm.toFixed(1) + '%' : '-'}</td>
        ${td(x.eps, (v) => fmtNum(v, 2))}<td>${usd(x.ocf)}</td>${td(x.fcf, (v) => usd(v))}<td>${x.dr != null ? x.dr.toFixed(1) + '%' : '-'}</td></tr>`).reverse().join('')}</tbody></table></div>`;
  };
  draw(Q.length ? 'q' : 'a');
  $('#uf-per').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#uf-per .on')?.classList.remove('on'); b.classList.add('on'); draw(b.dataset.k); });
  drawRiver(s, Q, reg);
}

function drawRiver(s, Q, reg) {
  const el = $('#ur-chart');
  const steps = [];
  for (let i = 3; i < Q.length; i++) {
    const w = Q.slice(i - 3, i + 1);
    if (w.every((x) => x.eps != null)) steps.push([addDays(Q[i].end, 45), w.reduce((t, x) => t + x.eps, 0)]);
  }
  const R = s._rows;
  const pts = [];
  let j = -1;
  for (const r of R) { while (j + 1 < steps.length && steps[j + 1][0] <= r.date) j++; if (j >= 0 && steps[j][1] > 0) pts.push({ date: r.date, close: r.close, eps: steps[j][1] }); }
  if (pts.length < 20) { el.closest('section').remove(); return; }
  const pes = pts.map((p) => p.close / p.eps).sort((a, b) => a - b);
  const qn = (p) => pes[Math.floor((pes.length - 1) * p)];
  const lo = qn(0.05), hi = qn(0.95);
  const mults = Array.from({ length: 6 }, (_, i) => Math.round(lo + ((hi - lo) * i) / 5));
  const colors = ['#1e3a5f', '#1d4e6f', '#16697a', '#3f7d5c', '#7a6a2a', '#8a3b3b'];
  const ch = LWC.createChart(el, chartOptions());
  reg(() => ch.remove());
  mults.forEach((m, i) => {
    const sr = ch.addLineSeries({ color: colors[i], lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    sr.setData(pts.map((p) => ({ time: p.date, value: p.eps * m })));
  });
  const price = ch.addLineSeries({ color: '#f5c542', lineWidth: 2, priceLineVisible: false });
  price.setData(pts.map((p) => ({ time: p.date, value: p.close })));
  ch.timeScale().fitContent();
  const p = pts.at(-1);
  $('#ur-leg').innerHTML = `<span class="muted">${ymd(p.date)}</span><span style="color:#f5c542">股價 <b>${fmtPrice(p.close)}</b>（${(p.close / p.eps).toFixed(1)} 倍）</span>` +
    mults.map((m, i) => `<span style="color:${colors[i] === '#1e3a5f' ? '#60a5fa' : colors[i]}">${m}倍 <b>${fmtNum(p.eps * m, 1)}</b></span>`).join('');
}

// ---------------- 重大訊息 ----------------
const FKIND = { split: ['分割合併', 'k-split'], fin: ['財報', 'k-fin'], k8: ['重大事件', 'k-ev'], offer: ['增資發行', 'k-cap'], f144: ['預計賣股', 'k-sell'], holder: ['大股東', 'k-agm'], lockup: ['解禁', 'k-lock'] };
export const splitText = (f, t) => (t > f ? `股票分割 ${+f} 股 → ${+t} 股` : `股票合併（反分割）${+f} 股 → ${+t} 股`);
export function renderEventsUS(s, body, ex) {
  // 股票分割／合併：來自收盤資料（Massive），併入申報列表
  const sps = (s.splits || []).map(([d, f, t]) => [d, t > f ? '分割' : '合併', splitText(f, t), 'split', '',
    t > f ? '持股股數變多、股價等比例下降，總市值不變；歷史股價已依比例調整' : '持股股數變少、股價等比例上升，總市值不變；不足一股的零股通常以現金買回']);
  const fil = [...(ex?.fil || []), ...sps].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  if (!fil.length && !ex?.lockup) { body.innerHTML = noData('申報'); return; }
  ex = ex || {};
  const t = today();
  const lock = ex.lockup ? `<div class="ev ${ex.lockup < t ? 'past' : ''}"><div class="evd"><b>${esc(ymd(ex.lockup))}</b><small>${ex.lockup >= t ? '預估' : '已過'}</small></div><span class="kind k-lock">解禁</span>
    <div class="evt">預估閉鎖期解禁（上市日 + 180 天）<small class="muted">實際日期與股數以公開說明書（S-1／424B4）為準；解禁後原股東、創投可在市場賣股。</small></div></div>` : '';
  body.innerHTML = `<section class="card"><div class="card-h"><h3>SEC 申報與重大訊息</h3><small class="muted">近一年・點「原文」看 SEC 文件（英文）</small></div>
    <div class="chips" id="ue-f"><button data-k="" class="on">全部</button>${Object.entries(FKIND).filter(([k]) => k === 'lockup' ? ex.lockup : fil.some((x) => x[3] === k)).map(([k, [n]]) => `<button data-k="${k}">${n}</button>`).join('')}</div>
    <div class="evlist" id="ue-list"></div>
    <p class="muted pad-s">股票分割／合併來自收盤資料（近兩年）；8-K 依事件類型歸類成中文；增資發行包含 S-1／S-3／F-1／F-3 登記與 424B 定價說明書（S-8 是員工認股，不算增資）；Form 144 是內部人預計賣股；13D／13G 是持股超過 5% 的股東申報。</p></section>`;
  const show = (k) => {
    const xs = fil.filter((x) => !k || x[3] === k);
    $('#ue-list').innerHTML = (!k || k === 'lockup' ? lock : '') + (k === 'lockup' ? '' : xs.map((x) => {
      const [kn, kc] = FKIND[x[3]] || ['訊息', ''];
      return `<div class="ev"><div class="evd"><b>${esc(ymd(x[0]))}</b><small>${esc(x[1])}</small></div><span class="kind ${kc}">${kn}</span>
        <div class="evt">${esc(x[2])}${x[5] ? `<small class="muted">${esc(x[5])}</small>` : ''}</div>${x[4] ? `<a class="ev-link" href="${esc(x[4])}" target="_blank" rel="noopener">原文</a>` : ''}</div>`;
    }).join('')) || '<div class="muted pad">沒有符合的申報</div>';
  };
  show('');
  $('#ue-f').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; $('#ue-f .on')?.classList.remove('on'); b.classList.add('on'); show(b.dataset.k); });
}
