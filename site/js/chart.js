// K 線圖：主圖（K 棒、均線、布林、成交量）＋ 任意數量副圖（技術指標或籌碼），時間軸與十字線同步。
import { aggregate, atr, atrTrail, bias, boll, dmi, ema, groupKey, kd, macd, obv, rsi, sma, wr } from './indicators.js';
import { DEFAULTS } from './params.js';
import { esc, fmtNum, fmtVol, md, ymd } from './format.js';
// 重大訊息標記：[縮寫, 顏色, 圖例 class, 名稱, 圖示, K 線上的文字]
const EV_MARK = {
  exdiv: ['息', '#16a34a', 'k-ex', '除權息', 'coin', '除權息'], conf: ['法', '#2563eb', 'k-conf', '法說會', 'mic', '法說會'], agm: ['股', '#7c3aed', 'k-agm', '股東會', 'people', '股東會'],
  fin: ['財', '#475569', 'k-fin', '財報', 'doc', '財報'], cb: ['債', '#db2777', 'k-cb', '可轉債', 'swap', '可轉債'], gdr: ['海', '#db2777', 'k-gdr', '海外籌資', 'globe', '海外籌資'],
  bond: ['債', '#db2777', 'k-bond', '公司債', 'scroll', '公司債'], cap: ['增', '#ea580c', 'k-cap', '現金增資', 'plus', '現增'], other: ['訊', '#64748b', '', '重大訊息', 'bell', '訊息'],
  // 美股
  k8: ['訊', '#64748b', 'k-ev', '重大事件', 'bell', '8-K'], offer: ['增', '#ea580c', 'k-cap', '增資發行', 'plus', '增資'],
  f144: ['賣', '#b91c1c', 'k-sell', '預計賣股', 'down', '144'], holder: ['股', '#7c3aed', 'k-agm', '大股東', 'people', '大股東'],
  lockup: ['解', '#9333ea', 'k-lock', '解禁', 'unlock', '解禁'], insb: ['買', '#dc2626', 'k-high', '內部人買進', 'up', '內部人買'],
  inss: ['賣', '#059669', 'k-sell', '內部人賣出', 'down', '內部人賣'],
  split: ['分', '#0891b2', 'k-split', '分割合併', 'swap', '分割'],
};
const svgI = (d) => `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const EV_ICON = {
  coin: svgI('<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2c-.6-.8-1.6-1.2-2.8-1.2-1.6 0-2.8.8-2.8 2s1.2 1.6 2.8 2 2.8.8 2.8 2-1.2 2-2.8 2c-1.2 0-2.2-.4-2.8-1.2M12 6.5V8M12 16v1.5"/>'),
  mic: svgI('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>'),
  people: svgI('<circle cx="9" cy="8" r="3"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><circle cx="17" cy="9" r="2.3"/><path d="M16 14c2.7-.2 4.5 1.6 4.5 4.5"/>'),
  doc: svgI('<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>'),
  swap: svgI('<path d="M4 8h13l-3-3M20 16H7l3 3"/>'),
  globe: svgI('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>'),
  scroll: svgI('<path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7"/><path d="M6 4a2 2 0 0 0-2 2v2h4V6a2 2 0 0 0-2-2zM10 9h6M10 13h6"/>'),
  plus: svgI('<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>'),
  up: svgI('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  down: svgI('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  unlock: svgI('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>'),
  bell: svgI('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
};

const LWC = window.LightweightCharts;
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

// 5 條均線的顏色；週期由參數決定（預設 5/10/20/60/120）
export const MA_COLORS = ['#f5c542', '#4fc3f7', '#c084fc', '#fb923c', '#94a3b8'];
export const maButtons = (p, on, id) => `<div class="chips small" id="${id}">${p.ma.n.map((n, i) => `<button class="${on.includes(i) ? 'on' : ''}" data-i="${i}" style="--c:${MA_COLORS[i]}">${p.ma.type === 'ema' ? 'EMA' : 'MA'}${n}</button>`).join('')}<button data-b="1" style="--c:#94a3b8">布林</button></div>`;

// 副圖指標（group 用於下拉選單分組）
export const PANES = {
  fi: { name: '外資買賣超', group: '籌碼' },
  it: { name: '投信買賣超', group: '籌碼' },
  dl: { name: '自營商買賣超', group: '籌碼' },
  tot: { name: '三大法人合計', group: '籌碼' },
  margin: { name: '融資餘額', group: '籌碼' },
  short: { name: '融券餘額／券資比', group: '籌碼' },
  sbl: { name: '借券賣出餘額', group: '籌碼' },
  qfii: { name: '外資持股比例', group: '籌碼' },
  big: { name: '大戶持股（集保）', group: '籌碼' },
  dt: { name: '當沖比率', group: '籌碼' },
  vol: { name: '成交量', group: '技術' },
  kd: { name: 'KD', group: '技術' },
  macd: { name: 'MACD', group: '技術' },
  rsi: { name: 'RSI', group: '技術' },
  bias: { name: '乖離率 BIAS', group: '技術' },
  wr: { name: '威廉 %R', group: '技術' },
  dmi: { name: 'DMI', group: '技術' },
  obv: { name: 'OBV 能量潮', group: '技術' },
  mkt_margin: { name: '融資餘額', group: '大盤' },
  mkt_fi: { name: '外資買賣超', group: '大盤' },
  mkt_it: { name: '投信買賣超', group: '大盤' },
};

const Y = '#f5c542', B = '#4fc3f7', P = '#c084fc', G = '#94a3b8', PK = '#f472b6';

export function chartOptions(extra = {}) {
  return {
    autoSize: true,
    layout: { background: { type: 'solid', color: 'transparent' }, textColor: css('--muted'), fontSize: 11 },
    grid: { vertLines: { color: css('--grid') }, horzLines: { color: css('--grid') } },
    rightPriceScale: { borderColor: css('--border'), minimumWidth: 72 },
    leftPriceScale: { visible: false },
    timeScale: { borderColor: css('--border'), rightOffset: 4, barSpacing: 7, minBarSpacing: 2 },
    crosshair: { mode: LWC.CrosshairMode.Normal },
    localization: { locale: 'zh-TW', dateFormat: 'yyyy/MM/dd' },
    ...extra,
  };
}

export class KChart {
  constructor({ main, legend, panes = [], volDiv = 1, volLabel = '張', cyqInfo = null, issued = null, params = DEFAULTS, maOn = [0, 1, 2, 3] }) {
    this.p = params;
    this.mainEl = main;
    this.cyqInfoEl = cyqInfo;
    this.issued = issued;
    this.cyqOn = false;
    this.cyqLines = [];
    this.events = [];   // 重大訊息 [{date, kind, title, detail}]
    this.evOn = false;
    this.evByTime = new Map();
    this.UP = css('--up');
    this.DN = css('--down');
    this.legendEl = legend;
    this.volDiv = volDiv;
    this.volLabel = volLabel;
    this.period = 'D';
    this.maOn = new Set(maOn);
    this.bollOn = false;
    this.rows = [];
    this.holding = [];
    this.lock = false;

    this.main = LWC.createChart(main, chartOptions());
    this.candle = this.main.addCandlestickSeries({
      upColor: this.UP, downColor: this.DN, borderUpColor: this.UP, borderDownColor: this.DN, wickUpColor: this.UP, wickDownColor: this.DN,
    });
    this.candle.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.24 } });
    this.vol = this.main.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    this.main.priceScale('vol').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    const line = { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    this.maSeries = MA_COLORS.map((color) => this.main.addLineSeries({ ...line, color }));
    this.bollSeries = [0, 1, 2].map(() => this.main.addLineSeries({ ...line, color: '#64748b', lineStyle: 2 }));
    // ATR 停損停利：移動停損線＋最新一根的停損／停利價位線
    this.atrOn = false;
    this.atrTrailSeries = this.main.addLineSeries({ lineWidth: 1.5, color: '#a78bfa', lineType: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    this.atrLines = [];

    this.panes = panes.map((p) => this._makePane(p));
    this.main.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (r) this.panes.forEach((p) => p.chart.timeScale().setVisibleLogicalRange(r)); });
    this.main.subscribeCrosshairMove((e) => this._cross(e.time, null));

    // 籌碼分布：疊在主圖右側的橫向長條（與價格軸對齊）
    this.cyqCanvas = document.createElement('canvas');
    this.cyqCanvas.className = 'cyq-canvas';
    main.appendChild(this.cyqCanvas);
    // 重大訊息圖示層（HTML 圖示，跟著 K 棒位置移動）
    this.evLayer = document.createElement('div');
    this.evLayer.className = 'ev-layer';
    main.appendChild(this.evLayer);
    this.main.timeScale().subscribeVisibleLogicalRangeChange(() => this._cyqSoon());
    this._ro = new ResizeObserver(() => this._cyqSoon());
    this._ro.observe(main);
  }

  toggleCYQ(on = !this.cyqOn) { this.cyqOn = on; this._cyqSoon(); return on; }

  _cyqSoon(time) {
    if (time !== undefined) this.cyqTime = time;
    if (this._cyqRaf) return;
    this._cyqRaf = requestAnimationFrame(() => { this._cyqRaf = null; this._drawCYQ(); this._placeEvents(); });
  }

  // 依「成交量 × 換手率衰減」估算各價位的持有成本分布（類似富途牛牛／通達信的籌碼分布）
  cyq(endDate, bins = 120, lookback = 250) {
    const R = this.rows;
    let idx = R.length - 1;
    if (endDate) while (idx > 0 && R[idx].date > endDate) idx--;
    if (idx < 1) return null;
    const start = Math.max(0, idx - lookback);
    let lo = Infinity, hi = -Infinity;
    for (let i = start; i <= idx; i++) { lo = Math.min(lo, R[i].low); hi = Math.max(hi, R[i].high); }
    if (!(hi > lo)) return null;
    const step = (hi - lo) / bins;
    const chips = new Float64Array(bins);
    const avgVol = R.slice(start, idx + 1).reduce((a, r) => a + (r.volume || 0), 0) / (idx - start + 1) || 1;
    for (let i = start; i <= idx; i++) {
      const r = R[i];
      const v = r.volume || 0;
      // 換手率：有發行股數用實際值，否則以平均量的 1/60 估算
      const to = Math.min(1, this.issued ? (v * this.volDiv * 1000) / this.issued : (v / avgVol) / 60);
      for (let b = 0; b < bins; b++) chips[b] *= 1 - to;
      const avg = (r.open + r.high + r.low + r.close) / 4;
      const b0 = Math.max(0, Math.floor((r.low - lo) / step)), b1 = Math.min(bins - 1, Math.floor((r.high - lo) / step));
      if (b1 <= b0) { chips[b0] += to; continue; }
      let wsum = 0;
      const w = [];
      for (let b = b0; b <= b1; b++) {
        const p = lo + (b + 0.5) * step;
        const x = p <= avg ? (avg > r.low ? (p - r.low) / (avg - r.low) : 1) : (r.high > avg ? (r.high - p) / (r.high - avg) : 1);
        w.push(Math.max(x, 0.02)); wsum += w.at(-1);
      }
      for (let b = b0; b <= b1; b++) chips[b] += (to * w[b - b0]) / wsum;
    }
    const total = chips.reduce((a, x) => a + x, 0);
    if (!total) return null;
    const close = R[idx].close;
    const price = (b) => lo + (b + 0.5) * step;
    let avgCost = 0, profit = 0;
    for (let b = 0; b < bins; b++) { avgCost += price(b) * chips[b]; if (price(b) <= close) profit += chips[b]; }
    avgCost /= total;
    const pct = (q) => { let acc = 0; for (let b = 0; b < bins; b++) { acc += chips[b]; if (acc >= total * q) return price(b); } return hi; };
    let sup = null, res = null;
    for (let b = 0; b < bins; b++) {
      if (price(b) < close && (sup == null || chips[b] > chips[sup])) sup = b;
      if (price(b) > close && (res == null || chips[b] > chips[res])) res = b;
    }
    return { lo, step, bins, chips, total, close, date: R[idx].date, avgCost, profit: profit / total,
      r70: [pct(0.15), pct(0.85)], r90: [pct(0.05), pct(0.95)],
      support: sup != null ? price(sup) : null, pressure: res != null ? price(res) : null };
  }

  _drawCYQ() {
    const cv = this.cyqCanvas, el = this.mainEl;
    const dpr = window.devicePixelRatio || 1;
    const W = el.clientWidth, H = el.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.cyqLines.forEach((l) => this.candle.removePriceLine(l));
    this.cyqLines = [];
    if (!this.cyqOn || !this.rows.length) { if (this.cyqInfoEl) this.cyqInfoEl.innerHTML = ''; return; }
    const bar = this.cyqTime && this.barByTime?.get(this.cyqTime);
    const d = this.cyq(bar ? bar.endDate || bar.time : null);
    if (!d) return;
    const plotW = W - this.main.priceScale('right').width();
    const plotH = H - this.main.timeScale().height();
    const maxW = Math.min(plotW * 0.32, 260);
    const mx = Math.max(...d.chips);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, plotW, plotH); ctx.clip();
    for (let b = 0; b < d.bins; b++) {
      if (!d.chips[b]) continue;
      const p0 = d.lo + b * d.step, p1 = p0 + d.step;
      const y0 = this.candle.priceToCoordinate(p1), y1 = this.candle.priceToCoordinate(p0);
      if (y0 == null || y1 == null) continue;
      const len = (d.chips[b] / mx) * maxW;
      ctx.fillStyle = p0 + d.step / 2 <= d.close ? 'rgba(242,54,69,.45)' : 'rgba(79,195,247,.45)';
      ctx.fillRect(plotW - len, y0, len, Math.max(1, y1 - y0 - 0.6));
    }
    ctx.restore();
    const line = (price, color, title, style) => price != null && this.cyqLines.push(this.candle.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
    line(d.avgCost, '#f5c542', '平均成本', 2);
    line(d.support, '#10b981', '支撐', 1);
    line(d.pressure, '#f23645', '壓力', 1);
    if (this.cyqInfoEl) {
      const f = (x) => fmtNum(x, x >= 100 ? 1 : 2);
      const conc = (r) => (((r[1] - r[0]) / (r[1] + r[0])) * 100).toFixed(1);
      this.cyqInfoEl.innerHTML = `<b>籌碼分布</b><span class="muted">${ymd(d.date)}</span>
        <span>獲利比例 <b class="up">${(d.profit * 100).toFixed(1)}%</b></span>
        <span style="color:#f5c542">平均成本 <b>${f(d.avgCost)}</b></span>
        <span style="color:#10b981">支撐 <b>${d.support != null ? f(d.support) : '-'}</b></span>
        <span style="color:#f23645">壓力 <b>${d.pressure != null ? f(d.pressure) : '-'}</b></span>
        <span>70%籌碼 <b>${f(d.r70[0])}–${f(d.r70[1])}</b>（集中度 ${conc(d.r70)}%）</span>
        <span>90%籌碼 <b>${f(d.r90[0])}–${f(d.r90[1])}</b></span>`;
    }
  }

  _makePane({ el, legendEl, mode }) {
    const chart = LWC.createChart(el, chartOptions({ timeScale: { visible: false, rightOffset: 4 }, handleScroll: false, handleScale: false, layout: { ...chartOptions().layout, attributionLogo: false } }));
    const pane = { chart, legendEl, mode, anchor: chart.addLineSeries({ visible: false, lastValueVisible: false, priceLineVisible: false }), series: [] };
    chart.subscribeCrosshairMove((e) => this._cross(e.time, pane));
    return pane;
  }

  _cross(time, src) {
    if (this.lock) return;
    this.lock = true;
    const b = time && this.barByTime?.get(time);
    if (src) {
      if (b) this.main.setCrosshairPosition(b.close, time, this.candle); else this.main.clearCrosshairPosition();
    }
    for (const p of this.panes) {
      if (p === src) continue;
      const s = p.series[0];
      const v = time ? s?.values.get(time) : null;
      if (s && v != null) p.chart.setCrosshairPosition(v, time, s.api); else p.chart.clearCrosshairPosition();
    }
    this.lock = false;
    this._legend(time);
    if (this.cyqOn) this._cyqSoon(time || null);
  }

  setRows(rows, { keepRange = false } = {}) { this.rows = rows; this.render(keepRange); }
  setHolding(h) { this.holding = h || []; this.panes.forEach((p) => p.mode === 'big' && this._renderPane(p)); }
  setPeriod(p) { this.period = p; this.render(); }
  // 重大訊息標記（K 棒上方的小標籤，十字線移到該根 K 棒時圖例會列出內容）
  setEvents(list) { this.events = list || []; this._drawEvents(); }
  toggleEvents(on = !this.evOn) { this.evOn = on; this._drawEvents(); this._legend(null); return on; }
  _drawEvents() {
    this.evByTime = new Map();
    if (!this.evOn || !this.bars?.length) { this._cyqSoon(); return; }
    const last = this.bars.at(-1).endDate || this.bars.at(-1).time;
    for (const e of this.events) {
      if (e.date < this.bars[0].time || e.date > last) continue;
      const t = this._snap(e.date);
      if (!t) continue;
      const arr = this.evByTime.get(t) || [];
      if (!arr.some((x) => x.kind === e.kind && x.title === e.title)) arr.push(e);
      this.evByTime.set(t, arr);
    }
    this._cyqSoon();
  }
  _placeEvents() {
    const L = this.evLayer;
    if (!L) return;
    if (!this.evOn || !this.evByTime.size) { L.innerHTML = ''; return; }
    const ts = this.main.timeScale(), w = ts.width();
    let html = '';
    for (const [time, arr] of this.evByTime) {
      const x = ts.timeToCoordinate(time);
      const b = this.barByTime.get(time);
      if (x == null || !b || x < 8 || x > w - 8) continue;
      const y = this.candle.priceToCoordinate(b.high);
      if (y == null) continue;
      const kinds = [...new Set(arr.map((e) => e.kind))];
      kinds.forEach((k, i) => {
        const m = EV_MARK[k] || EV_MARK.other;
        const top = Math.max(2, y - 28 - i * 25);
        const label = k === 'exdiv' || k === 'split' ? (arr.find((e) => e.kind === k)?.title || m[5]) : m[5];
        html += `<span class="ev-ico${i ? ' up' : ''}" style="left:${x.toFixed(1)}px;top:${top.toFixed(1)}px;--c:${m[1]}">${EV_ICON[m[4]]}<em>${esc(label)}</em></span>`;
      });
    }
    L.innerHTML = html;
  }
  setPaneMode(i, mode) { this.panes[i].mode = mode; this._renderPane(this.panes[i]); this._legend(null); }
  toggleMA(i) { this.maOn.has(i) ? this.maOn.delete(i) : this.maOn.add(i); this.render(true); return [...this.maOn]; }
  setParams(p) { this.p = p; this.render(true); }
  toggleBoll() { this.bollOn = !this.bollOn; this.render(true); }
  toggleATR(on = !this.atrOn) { this.atrOn = on; this.render(true); return on; }
  _drawATR(bars) {
    this.atrLines.forEach((l) => this.candle.removePriceLine(l)); this.atrLines = [];
    this.atrValues = null;
    if (!this.atrOn || bars.length < this.p.atr.n + 1) { this.atrTrailSeries.setData([]); this.atrTrailSeries.setMarkers([]); return; }
    const { n, sl, tp, trail, look } = this.p.atr;
    const A = atr(bars, n), T = atrTrail(bars, A, trail, look);
    this.atrValues = { A: new Map(bars.map((b, i) => [b.time, A[i]])), T: new Map(bars.map((b, i) => [b.time, T.line[i]])) };
    this.atrTrailSeries.setData(bars.map((b, i) => (T.line[i] == null ? { time: b.time } : { time: b.time, value: T.line[i] })));
    this.atrTrailSeries.setMarkers(T.exits.slice(-30).map(({ i }) => ({ time: bars[i].time, position: 'aboveBar', color: '#a78bfa', shape: 'arrowDown', text: '跌破' })));
    const last = bars.at(-1), a = A.at(-1);
    const add = (price, color, title, style = 2) => this.atrLines.push(this.candle.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
    add(last.close + tp * a, this.UP, `停利 +${tp}ATR`);
    add(last.close - sl * a, this.DN, `停損 −${sl}ATR`);
    if (T.line.at(-1) != null) add(T.line.at(-1), '#a78bfa', '移動停損', 1);
  }

  render(keepRange = false) {
    const range = keepRange ? this.main.timeScale().getVisibleLogicalRange() : null;
    const bars = aggregate(this.rows, this.period);
    this.bars = bars;
    this.times = bars.map((b) => b.time);
    this.barByTime = new Map(bars.map((b) => [b.time, b]));
    const pts = (arr) => bars.map((b, i) => (arr[i] == null ? { time: b.time } : { time: b.time, value: arr[i] }));
    this.candle.setData(bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
    this.vol.setData(bars.map((b) => ({ time: b.time, value: (b.volume || 0) / this.volDiv, color: (b.close >= b.open ? this.UP : this.DN) + '80' })));
    const closes = bars.map((b) => b.close);
    this.maValues = {};
    const maf = this.p.ma.type === 'ema' ? ema : sma;
    this.p.ma.n.forEach((n, i) => {
      const v = maf(closes, n);
      this.maValues[i] = new Map(bars.map((b, j) => [b.time, v[j]]));
      this.maSeries[i].setData(this.maOn.has(i) ? pts(v) : []);
    });
    const bb = boll(closes, this.p.boll.n, this.p.boll.k);
    ['upper', 'mid', 'lower'].forEach((k, i) => this.bollSeries[i].setData(this.bollOn ? pts(bb[k]) : []));
    this._drawATR(bars);
    this.panes.forEach((p) => { p.anchor.setData(this.times.map((time) => ({ time }))); this._renderPane(p); });
    if (range) this.main.timeScale().setVisibleLogicalRange(range);
    else {
      const n = bars.length, show = window.innerWidth < 700 ? 70 : 140;
      this.main.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - show), to: n + 3 });
    }
    this._drawEvents();
    this._legend(null);
    this._cyqSoon(null);
  }

  // 依週期把日期對到 K 棒時間（集保週資料、週月 K 用）
  _snap(date) {
    if (this.period === 'D') {
      if (this.barByTime.has(date)) return date;
      let lo = 0, hi = this.times.length - 1, ans = null;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (this.times[m] <= date) { ans = this.times[m]; lo = m + 1; } else hi = m - 1; }
      return ans;
    }
    const k = groupKey(date, this.period);
    const b = this.bars.find((x) => groupKey(x.time, this.period) === k);
    return b ? b.time : null;
  }

  _add(p, type, arrOrMap, opts = {}, meta = {}) {
    const base = { priceLineVisible: false, lastValueVisible: !opts.priceScaleId, ...opts };
    const api = type === 'hist' ? p.chart.addHistogramSeries(base) : p.chart.addLineSeries({ lineWidth: 1.5, crosshairMarkerVisible: false, ...base });
    if (meta.int) api.applyOptions({ priceFormat: { type: 'price', precision: 0, minMove: 1 } });
    if (opts.priceScaleId === 'ov') p.chart.priceScale('ov').applyOptions({ scaleMargins: { top: 0.12, bottom: 0.08 } });
    const values = arrOrMap instanceof Map ? arrOrMap : new Map(this.bars.map((b, i) => [b.time, arrOrMap[i]]));
    const data = [];
    for (const t of this.times) {
      const v = values.get(t);
      if (v == null || Number.isNaN(v)) continue;
      const pt = { time: t, value: v };
      if (meta.sign) pt.color = v >= 0 ? this.UP : this.DN;
      if (meta.colorFn) pt.color = meta.colorFn(t);
      data.push(pt);
    }
    api.setData(data);
    p.series.push({ api, values, meta: { color: opts.color, ...meta } });
  }

  _renderPane(p) {
    p.series.forEach((s) => p.chart.removeSeries(s.api));
    (p.extra || []).forEach((x) => p.chart.removeSeries(x));
    p.series = [];
    p.extra = [];
    p.msg = '';
    const bars = this.bars || [];
    const f = (k) => bars.map((b) => b[k]);
    const closes = f('close');
    const has = (k) => bars.some((b) => b[k] != null);
    const mode = p.mode;
    if (['fi', 'it', 'dl', 'tot'].includes(mode)) {
      if (!has(mode)) p.msg = '尚無法人資料';
      else {
        const v = f(mode);
        let acc = 0;
        const cum = v.map((x) => (x == null ? null : (acc += x)));
        this._add(p, 'hist', v, {}, { name: '買賣超', unit: '張', sign: true, int: true });
        this._add(p, 'line', cum, { color: Y, priceScaleId: 'ov' }, { name: '區間累計', unit: '張', int: true });
      }
    } else if (mode === 'margin') {
      if (!has('mbal')) p.msg = '尚無融資資料';
      else {
        const bal = f('mbal');
        this._add(p, 'hist', bal.map((x, i) => (x != null && bal[i - 1] != null ? x - bal[i - 1] : null)), { priceScaleId: 'ov' }, { name: '增減', unit: '張', sign: true, int: true });
        this._add(p, 'line', bal, { color: '#f87171' }, { name: '融資餘額', unit: '張', int: true });
      }
    } else if (mode === 'short') {
      if (!has('sbal')) p.msg = '尚無融券資料';
      else {
        this._add(p, 'line', f('sbal'), { color: '#4ade80' }, { name: '融券餘額', unit: '張', int: true });
        this._add(p, 'line', bars.map((b) => (b.mbal ? (b.sbal / b.mbal) * 100 : null)), { color: Y, priceScaleId: 'ov', lineWidth: 1 }, { name: '券資比', unit: '%' });
      }
    } else if (mode === 'sbl') {
      if (!has('sblb')) p.msg = '尚無借券資料';
      else this._add(p, 'line', f('sblb'), { color: '#38bdf8' }, { name: '借券賣出餘額', unit: '張', int: true });
    } else if (mode === 'qfii') {
      if (!has('qp')) p.msg = '尚無外資持股資料';
      else this._add(p, 'line', f('qp'), { color: B }, { name: '外資持股', unit: '%' });
    } else if (mode === 'dt') {
      if (!has('dtv')) p.msg = '尚無當沖資料';
      else this._add(p, 'hist', bars.map((b) => (b.dtv != null && b.volume ? (b.dtv / b.volume) * 100 : null)), { color: '#a78bfa' }, { name: '當沖比率', unit: '%' });
    } else if (mode === 'big') {
      const w = this.holding || [];
      if (!w.length) p.msg = '尚無集保資料';
      else {
        const m = (k) => { const out = new Map(); for (const x of w) { const t = this._snap(x.d); if (t && x[k] != null) out.set(t, x[k]); } return out; };
        this._add(p, 'line', m('big1000'), { color: P, lineType: 1 }, { name: '千張大戶', unit: '%' });
        this._add(p, 'line', m('big400'), { color: PK, lineType: 1 }, { name: '400張以上', unit: '%' });
        this._add(p, 'line', m('holders'), { color: G, priceScaleId: 'ov', lineType: 1, lineStyle: 2 }, { name: '股東人數', unit: '人', int: true });
      }
    } else if (mode === 'mkt_fi' || mode === 'mkt_it') {
      const k = mode === 'mkt_fi' ? 'fi' : 'it';
      if (!has(k)) p.msg = '尚無法人資料';
      else {
        const v = f(k);
        let acc = 0;
        this._add(p, 'hist', v, {}, { name: '買賣超', unit: '億', sign: true });
        this._add(p, 'line', v.map((x) => (x == null ? null : (acc += x))), { color: Y, priceScaleId: 'ov' }, { name: '區間累計', unit: '億' });
      }
    } else if (mode === 'mkt_margin') {
      if (!has('mbal')) p.msg = '尚無融資資料';
      else {
        const bal = f('mbal');
        this._add(p, 'hist', bal.map((x, i) => (x != null && bal[i - 1] != null ? x - bal[i - 1] : null)), { priceScaleId: 'ov' }, { name: '增減', unit: '張', sign: true, int: true });
        this._add(p, 'line', bal, { color: '#f87171' }, { name: '融資餘額', unit: '張', int: true });
      }
    } else if (mode === 'vol') {
      const v = f('volume');
      this._add(p, 'hist', v.map((x) => (x || 0) / this.volDiv), {}, { name: '量', unit: this.volLabel, int: true, colorFn: (t) => { const b = this.barByTime.get(t); return (b.close >= b.open ? this.UP : this.DN) + 'aa'; } });
      for (const [n, c] of [[this.p.vol.n1, Y], [this.p.vol.n2, B]]) this._add(p, 'line', sma(v, n).map((x) => (x == null ? null : x / this.volDiv)), { color: c, lineWidth: 1 }, { name: '均量' + n, unit: this.volLabel, int: true });
    } else if (mode === 'kd') {
      // KD（預設台灣常用 9,3,3，可調整）；K 值進入超買區（預設 80）塗紅、超賣區（預設 20）塗綠（同 XQ、理財節目的顯示方式），
      // 連續 3 日以上停留在區內（高檔／低檔鈍化）以圓點標示
      const q = this.p.kd;
      const { K, D } = kd(bars, q.n, q.k, q.d);
      this._add(p, 'line', K, { color: Y }, { name: `KD(${q.n},${q.k},${q.d})　K` });
      this._add(p, 'line', D, { color: B }, { name: 'D' });
      const kpts = bars.map((b, i) => (K[i] == null ? null : { time: b.time, value: K[i] })).filter(Boolean);
      const zone = (price, top) => {
        const z = p.chart.addBaselineSeries({
          baseValue: { type: 'price', price }, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
          topLineColor: 'rgba(0,0,0,0)', bottomLineColor: 'rgba(0,0,0,0)',
          topFillColor1: top ? 'rgba(242,54,69,.75)' : 'rgba(0,0,0,0)', topFillColor2: top ? 'rgba(242,54,69,.45)' : 'rgba(0,0,0,0)',
          bottomFillColor1: top ? 'rgba(0,0,0,0)' : 'rgba(16,185,129,.45)', bottomFillColor2: top ? 'rgba(0,0,0,0)' : 'rgba(16,185,129,.75)',
        });
        z.setData(kpts);
        p.extra.push(z);
      };
      zone(q.ob, true);
      zone(q.os, false);
      const k0 = p.series[0].api;
      k0.createPriceLine({ price: q.ob, color: 'rgba(242,54,69,.6)', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '超買' });
      k0.createPriceLine({ price: q.os, color: 'rgba(16,185,129,.6)', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '超賣' });
      const marks = [];
      let hi = 0, lo = 0;
      bars.forEach((b, i) => {
        const k = K[i];
        hi = k != null && k > q.ob ? hi + 1 : 0;
        lo = k != null && k < q.os ? lo + 1 : 0;
        if (hi >= q.dull) marks.push({ time: b.time, position: 'aboveBar', color: '#f23645', shape: 'circle', size: 0.4 });
        if (lo >= q.dull) marks.push({ time: b.time, position: 'belowBar', color: '#10b981', shape: 'circle', size: 0.4 });
      });
      k0.setMarkers(marks);
    } else if (mode === 'macd') {
      const { dif, dea, osc } = macd(closes, this.p.macd.fast, this.p.macd.slow, this.p.macd.sig);
      this._add(p, 'hist', osc, {}, { name: 'OSC', sign: true });
      this._add(p, 'line', dif, { color: Y }, { name: 'DIF' });
      this._add(p, 'line', dea, { color: B }, { name: 'MACD' });
    } else if (mode === 'rsi') {
      for (const [n, c] of [[this.p.rsi.n1, Y], [this.p.rsi.n2, B]]) this._add(p, 'line', rsi(closes, n), { color: c }, { name: 'RSI' + n });
    } else if (mode === 'bias') {
      for (const [n, c] of [[this.p.bias.n1, Y], [this.p.bias.n2, B], [this.p.bias.n3, P]]) this._add(p, 'line', bias(closes, n), { color: c }, { name: 'BIAS' + n, unit: '%' });
    } else if (mode === 'wr') {
      for (const [n, c] of [[this.p.wr.n1, Y], [this.p.wr.n2, B]]) this._add(p, 'line', wr(bars, n), { color: c }, { name: '%R' + n });
    } else if (mode === 'dmi') {
      const d = dmi(bars, this.p.dmi.n);
      this._add(p, 'line', d.pdi, { color: '#f87171' }, { name: '+DI' });
      this._add(p, 'line', d.mdi, { color: '#4ade80' }, { name: '-DI' });
      this._add(p, 'line', d.adx, { color: Y }, { name: 'ADX' });
    } else if (mode === 'obv') {
      this._add(p, 'line', obv(bars), { color: B }, { name: 'OBV', unit: this.volLabel, int: true });
    }
    const r = this.main.timeScale().getVisibleLogicalRange();
    if (r) p.chart.timeScale().setVisibleLogicalRange(r);
  }

  _legend(time) {
    if (!this.bars?.length) return;
    const b = (time && this.barByTime.get(time)) || this.bars.at(-1);
    const t = b.time;
    const c = b.change > 0 ? 'up' : b.change < 0 ? 'down' : '';
    const prev = b.close - b.change;
    const pct = prev ? (b.change / prev) * 100 : 0;
    const ma = this.p.ma.n.map((n, i) => (this.maOn.has(i) ? `<span style="color:${MA_COLORS[i]}">${this.p.ma.type === 'ema' ? 'EMA' : 'MA'}${n} ${fmtNum(this.maValues[i].get(t))}</span>` : '')).join('');
    const label = b.endDate && b.endDate !== b.time ? `${ymd(b.time)}~${b.endDate.slice(5).replace("-", "/")}` : ymd(b.time);
    if (this.legendEl) {
      this.legendEl.innerHTML = `<span class="muted">${label}</span><span>開<b class="${c}">${fmtNum(b.open)}</b></span><span>高<b class="${c}">${fmtNum(b.high)}</b></span>
        <span>低<b class="${c}">${fmtNum(b.low)}</b></span><span>收<b class="${c}">${fmtNum(b.close)}</b></span>
        <span class="${c}">${b.change > 0 ? '+' : ''}${fmtNum(b.change)} (${pct.toFixed(2)}%)</span>
        <span>${this.volLabel === '億' ? '值' : '量'} ${fmtVol((b.volume || 0) / this.volDiv)}${this.volLabel}</span>${ma}`;
      const av = this.atrValues?.A.get(t);
      if (av != null) {
        const { n, sl, tp } = this.p.atr, tv = this.atrValues.T.get(t);
        this.legendEl.innerHTML += `<div class="atr-legend"><span>ATR${n} <b>${fmtNum(av)}</b> <small class="muted">(${(av / b.close * 100).toFixed(1)}%)</small></span><span>停損 <b class="down">${fmtNum(b.close - sl * av)}</b></span><span>停利 <b class="up">${fmtNum(b.close + tp * av)}</b></span>${tv != null ? `<span style="color:#a78bfa">移動停損 <b>${fmtNum(tv)}</b></span>` : ''}<small class="muted">以當日收盤進場估算，報酬風險比 ${(tp / sl).toFixed(1)}</small></div>`;
      }
      const evs = this.evOn ? this.evByTime.get(t) : null;
      if (evs?.length) this.legendEl.innerHTML += `<div class="ev-legend">${evs.map((e) => `<span class="kind ${(EV_MARK[e.kind] || EV_MARK.other)[2]}">${(EV_MARK[e.kind] || EV_MARK.other)[3]}</span> ${esc(md(e.date))} ${esc(e.title)}${e.detail ? ` <small class="muted">${esc(e.detail)}</small>` : ''}`).join('<br>')}</div>`;
    }
    for (const p of this.panes) {
      if (!p.legendEl) continue;
      if (p.msg) { p.legendEl.innerHTML = `<span class="muted">${p.msg}</span>`; continue; }
      p.legendEl.innerHTML = p.series.map((s) => {
        const v = s.values.get(t);
        const cl = s.meta.sign ? (v > 0 ? 'up' : v < 0 ? 'down' : '') : '';
        const txt = v == null ? '-' : s.meta.int ? fmtVol(v) : fmtNum(v, 2);
        return `<span style="${s.meta.color ? `color:${s.meta.color}` : ''}">${s.meta.name} <b class="${cl}">${txt}</b>${v != null && s.meta.unit ? s.meta.unit : ''}</span>`;
      }).join('');
    }
  }

  dispose() {
    this._ro?.disconnect();
    this.main.remove();
    this.panes.forEach((p) => p.chart.remove());
  }
}
