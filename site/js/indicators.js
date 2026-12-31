// 技術指標與週/月 K 彙整（純函式）

export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    prev = prev == null ? v : v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// KD（台灣慣用 9,3,3）
export function kd(bars, n = 9, ks = 3, ds = 3) {
  const K = [], D = [];
  let k = 50, d = 50;
  for (let i = 0; i < bars.length; i++) {
    const from = Math.max(0, i - n + 1);
    let hi = -Infinity, lo = Infinity;
    for (let j = from; j <= i; j++) { hi = Math.max(hi, bars[j].high); lo = Math.min(lo, bars[j].low); }
    const rsv = hi === lo ? 50 : ((bars[i].close - lo) / (hi - lo)) * 100;
    k = ((ks - 1) / ks) * k + rsv / ks;
    d = ((ds - 1) / ds) * d + k / ds;
    K.push(i >= n - 1 ? k : null);
    D.push(i >= n - 1 ? d : null);
  }
  return { K, D };
}

export function macd(closes, fast = 12, slow = 26, sig = 9) {
  const f = ema(closes, fast), s = ema(closes, slow);
  const dif = closes.map((_, i) => (f[i] != null && s[i] != null ? f[i] - s[i] : null));
  const dea = ema(dif, sig);
  const osc = dif.map((v, i) => (v != null && dea[i] != null ? v - dea[i] : null));
  return { dif, dea, osc };
}

export function rsi(closes, n) {
  const out = new Array(closes.length).fill(null);
  let up = 0, dn = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const u = Math.max(ch, 0), d = Math.max(-ch, 0);
    if (i <= n) {
      up += u / n; dn += d / n;
      if (i === n) out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    } else {
      up = (up * (n - 1) + u) / n;
      dn = (dn * (n - 1) + d) / n;
      out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    }
  }
  return out;
}

export function boll(closes, n = 20, k = 2) {
  const mid = sma(closes, n);
  const upper = [], lower = [];
  for (let i = 0; i < closes.length; i++) {
    if (mid[i] == null) { upper.push(null); lower.push(null); continue; }
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / n);
    upper.push(mid[i] + k * sd); lower.push(mid[i] - k * sd);
  }
  return { mid, upper, lower };
}

// 取得某日期所屬週/月的分組鍵
export function groupKey(date, period) {
  if (period === 'M') return date.slice(0, 7);
  if (period === 'W') {
    const d = new Date(date + 'T00:00:00Z');
    const day = (d.getUTCDay() + 6) % 7; // 週一 = 0
    d.setUTCDate(d.getUTCDate() - day);
    return d.toISOString().slice(0, 10);
  }
  return date;
}

// 乖離率 BIAS
export function bias(closes, n) {
  const m = sma(closes, n);
  return closes.map((c, i) => (m[i] ? ((c - m[i]) / m[i]) * 100 : null));
}

// 威廉指標 %R（-100~0）
export function wr(bars, n = 14) {
  return bars.map((b, i) => {
    if (i < n - 1) return null;
    let hi = -Infinity, lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, bars[j].high); lo = Math.min(lo, bars[j].low); }
    return hi === lo ? -50 : ((hi - b.close) / (hi - lo)) * -100;
  });
}

// DMI（+DI、-DI、ADX），Wilder 平滑
export function dmi(bars, n = 14) {
  const pdi = [], mdi = [], adx = [];
  let tr = 0, pdm = 0, mdm = 0, ad = null;
  for (let i = 0; i < bars.length; i++) {
    if (i === 0) { pdi.push(null); mdi.push(null); adx.push(null); continue; }
    const b = bars[i], p = bars[i - 1];
    const t = Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close));
    const up = b.high - p.high, dn = p.low - b.low;
    const pd = up > dn && up > 0 ? up : 0, md = dn > up && dn > 0 ? dn : 0;
    tr = i <= n ? tr + t : tr - tr / n + t;
    pdm = i <= n ? pdm + pd : pdm - pdm / n + pd;
    mdm = i <= n ? mdm + md : mdm - mdm / n + md;
    if (i < n) { pdi.push(null); mdi.push(null); adx.push(null); continue; }
    const P = tr ? (pdm / tr) * 100 : 0, M = tr ? (mdm / tr) * 100 : 0;
    const dx = P + M ? (Math.abs(P - M) / (P + M)) * 100 : 0;
    ad = ad == null ? dx : (ad * (n - 1) + dx) / n;
    pdi.push(P); mdi.push(M); adx.push(i >= 2 * n ? ad : null);
  }
  return { pdi, mdi, adx };
}

// 能量潮 OBV（張）
export function obv(bars) {
  let v = 0;
  return bars.map((b, i) => {
    if (i) v += b.close > bars[i - 1].close ? b.volume : b.close < bars[i - 1].close ? -b.volume : 0;
    return v;
  });
}

// 週/月彙整時：流量欄位加總，存量欄位取最後一筆
const SUM_FIELDS = ['volume', 'amount', 'fi', 'it', 'dl', 'tot', 'mb', 'ms', 'sb', 'ss', 'off', 'dtv'];
const LAST_FIELDS = ['mbal', 'sbal', 'qp', 'sblb', 'pe', 'pb', 'dy'];

// 日 K -> 週/月 K。time 取該區間第一個交易日。
export function aggregate(rows, period) {
  if (period === 'D') return rows.map((r) => ({ ...r, time: r.date }));
  const out = [];
  let cur = null, key = null;
  for (const r of rows) {
    const k = groupKey(r.date, period);
    if (k !== key) {
      if (cur) out.push(cur);
      key = k;
      cur = { time: r.date, date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, prevClose: r.close - (r.change || 0) };
      SUM_FIELDS.forEach((f) => (cur[f] = null));
    }
    SUM_FIELDS.forEach((f) => { if (r[f] != null) cur[f] = (cur[f] || 0) + r[f]; });
    LAST_FIELDS.forEach((f) => { if (r[f] != null) cur[f] = r[f]; });
    cur.high = Math.max(cur.high, r.high);
    cur.low = Math.min(cur.low, r.low);
    cur.close = r.close;
    cur.endDate = r.date;
  }
  if (cur) out.push(cur);
  out.forEach((b) => (b.change = b.close - b.prevClose));
  return out;
}

// ATR（Wilder 平滑）與 ATR 停損停利
export function atr(bars, n = 14) {
  const out = new Array(bars.length).fill(null);
  let a = null, sum = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], pc = i ? bars[i - 1].close : b.close;
    const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    if (i < n) { sum += tr; if (i === n - 1) out[i] = a = sum / n; }
    else out[i] = a = (a * (n - 1) + tr) / n;
  }
  return out;
}
// 移動停損（吊燈式）：近 look 根最高價 − mult×ATR，只上移不下移；收盤跌破就出場，下一根重新起算
export function atrTrail(bars, A, mult = 3, look = 22) {
  const out = new Array(bars.length).fill(null), exits = [];
  let stop = null;
  for (let i = 0; i < bars.length; i++) {
    if (A[i] == null) continue;
    let hh = -Infinity;
    for (let j = Math.max(0, i - look + 1); j <= i; j++) hh = Math.max(hh, bars[j].high);
    const raw = hh - mult * A[i];
    if (stop != null && bars[i].close < stop) { exits.push({ i, price: stop }); stop = null; continue; }
    stop = stop == null ? raw : Math.max(stop, raw);
    out[i] = stop;
  }
  return { line: out, exits };
}
