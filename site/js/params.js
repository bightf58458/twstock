// 技術指標參數：預設值、讀取（與預設合併）、調整視窗。
// 使用者的設定存在 store 的 'indParams'（只存改過的指標，跨裝置同步、匯出）；
// 之後新增指標或欄位時，沒設定過的一律用預設值，舊資料不會遺失。

export const DEFAULTS = {
  ma: { type: 'sma', n: [5, 10, 20, 60, 120] },
  boll: { n: 20, k: 2 },
  vol: { n1: 5, n2: 20 },
  kd: { n: 9, k: 3, d: 3, ob: 80, os: 20, dull: 3 },
  macd: { fast: 12, slow: 26, sig: 9 },
  rsi: { n1: 6, n2: 12 },
  bias: { n1: 10, n2: 20, n3: 60 },
  wr: { n1: 14, n2: 28 },
  dmi: { n: 14 },
  atr: { n: 14, sl: 2, tp: 3, trail: 3, look: 22 },
};

// 每個欄位：[key, 名稱, 最小, 最大, 間距]
const SCHEMA = [
  ['ma', '均線 MA', [['n.0', '均線 1'], ['n.1', '均線 2'], ['n.2', '均線 3'], ['n.3', '均線 4'], ['n.4', '均線 5']].map(([k, n]) => [k, n, 1, 480, 1]), '週K、月K 以 K 棒根數計算'],
  ['boll', '布林通道', [['n', '週期', 2, 200, 1], ['k', '標準差倍數', 0.5, 5, 0.1]]],
  ['vol', '成交量均量', [['n1', '均量 1', 1, 240, 1], ['n2', '均量 2', 1, 240, 1]]],
  ['kd', 'KD', [['n', 'RSV 週期', 2, 100, 1], ['k', 'K 平滑', 1, 20, 1], ['d', 'D 平滑', 1, 20, 1], ['ob', '超買線', 50, 100, 1], ['os', '超賣線', 0, 50, 1], ['dull', '鈍化天數', 1, 20, 1]], '自選的「KD 死亡交叉」警示也使用這組參數'],
  ['macd', 'MACD', [['fast', '快線 EMA', 2, 100, 1], ['slow', '慢線 EMA', 3, 200, 1], ['sig', '訊號線', 2, 100, 1]]],
  ['rsi', 'RSI', [['n1', '週期 1', 2, 100, 1], ['n2', '週期 2', 2, 100, 1]]],
  ['bias', '乖離率 BIAS', [['n1', '週期 1', 2, 480, 1], ['n2', '週期 2', 2, 480, 1], ['n3', '週期 3', 2, 480, 1]]],
  ['wr', '威廉 %R', [['n1', '週期 1', 2, 200, 1], ['n2', '週期 2', 2, 200, 1]]],
  ['dmi', 'DMI', [['n', '週期', 2, 100, 1]]],
  ['atr', 'ATR 停損停利', [['n', 'ATR 週期', 2, 100, 1], ['sl', '停損倍數', 0.5, 10, 0.1], ['tp', '停利倍數', 0.5, 20, 0.1], ['trail', '移動停損倍數', 0.5, 10, 0.1], ['look', '移動停損回看根數', 2, 200, 1]], '停損＝進場價 − 停損倍數×ATR；停利＝進場價 ＋ 停利倍數×ATR；移動停損＝近 N 根最高價 − 倍數×ATR（只上移）。資產明細以平均成本為進場價'],
];

const clone = (o) => JSON.parse(JSON.stringify(o));
const getK = (o, k) => k.split('.').reduce((a, x) => a?.[x], o);
const setK = (o, k, v) => { const p = k.split('.'); const last = p.pop(); p.reduce((a, x) => a[x], o)[last] = v; };

// 與預設合併：只接受型別正確、在範圍內的值
export function getParams(store) {
  const saved = store.get('indParams', {}) || {};
  const out = clone(DEFAULTS);
  for (const [id, , fields] of SCHEMA) {
    for (const [k, , min, max] of fields) {
      const v = getK(saved[id], k);
      if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) setK(out[id], k, v);
    }
  }
  if (saved.ma?.type === 'ema') out.ma.type = 'ema';
  if (out.macd.fast >= out.macd.slow) { out.macd.fast = DEFAULTS.macd.fast; out.macd.slow = DEFAULTS.macd.slow; }
  if (out.kd.os >= out.kd.ob) { out.kd.ob = DEFAULTS.kd.ob; out.kd.os = DEFAULTS.kd.os; }
  return out;
}

// 只存和預設不同的部分
function diff(p) {
  const out = {};
  for (const id of Object.keys(DEFAULTS)) if (JSON.stringify(p[id]) !== JSON.stringify(DEFAULTS[id])) out[id] = p[id];
  return out;
}

export const paramSummary = (p) => `MA ${p.ma.n.join('/')}${p.ma.type === 'ema' ? '（EMA）' : ''}・KD(${p.kd.n},${p.kd.k},${p.kd.d})・MACD(${p.macd.fast},${p.macd.slow},${p.macd.sig})・RSI ${p.rsi.n1}/${p.rsi.n2}`;

export function openParams(store, onSave) {
  const p = getParams(store);
  document.querySelector('.modal')?.remove();
  const box = document.createElement('div');
  box.className = 'modal';
  const field = (id, [k, name, min, max, step]) => `<label>${name}<input type="number" data-id="${id}" data-k="${k}" min="${min}" max="${max}" step="${step}" inputmode="decimal" value="${getK(p[id], k)}"></label>`;
  box.innerHTML = `<div class="modal-card prm-modal" role="dialog" aria-modal="true"><div class="card-h"><h3>技術指標參數</h3><button class="x" data-close aria-label="關閉">✕</button></div>
    <form class="form prm-form">
      ${SCHEMA.map(([id, title, fields, note]) => `<fieldset data-sec="${id}"><legend>${title}<button type="button" class="btn ghost prm-reset" data-reset="${id}">預設</button></legend>
        ${id === 'ma' ? `<div class="seg prm-type" id="prm-matype"><button type="button" data-k="sma" class="${p.ma.type === 'sma' ? 'on' : ''}">簡單 SMA</button><button type="button" data-k="ema" class="${p.ma.type === 'ema' ? 'on' : ''}">指數 EMA</button></div>` : ''}
        <div class="prm-grid">${fields.map((f) => field(id, f)).join('')}</div>${note ? `<small class="muted">${note}</small>` : ''}</fieldset>`).join('')}
      <p class="err pad-s" id="prm-err"></p>
      <div class="modal-act"><button type="button" class="btn ghost" id="prm-all">全部恢復預設</button><button type="button" class="btn" data-close>取消</button><button class="btn primary">套用</button></div>
    </form></div>`;
  document.body.appendChild(box);
  const form = box.querySelector('form');
  box.addEventListener('click', (e) => {
    if (e.target === box || e.target.closest('[data-close]')) { box.remove(); return; }
    const r = e.target.closest('[data-reset]');
    if (r) form.querySelectorAll(`input[data-id="${r.dataset.reset}"]`).forEach((i) => (i.value = getK(DEFAULTS[i.dataset.id], i.dataset.k)));
    if (r?.dataset.reset === 'ma') setType('sma');
    const t = e.target.closest('#prm-matype button');
    if (t) setType(t.dataset.k);
  });
  const setType = (k) => form.querySelectorAll('#prm-matype button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
  box.querySelector('#prm-all').onclick = () => {
    form.querySelectorAll('input[data-id]').forEach((i) => (i.value = getK(DEFAULTS[i.dataset.id], i.dataset.k)));
    setType('sma');
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = (m) => (box.querySelector('#prm-err').textContent = m);
    const next = clone(p);
    for (const i of form.querySelectorAll('input[data-id]')) {
      const v = +i.value;
      if (i.value === '' || !Number.isFinite(v) || v < +i.min || v > +i.max) return err(`「${i.closest('label').firstChild.textContent}」需介於 ${i.min}～${i.max}`), i.focus();
      setK(next[i.dataset.id], i.dataset.k, +i.step < 1 ? +v.toFixed(2) : Math.round(v));
    }
    next.ma.type = form.querySelector('#prm-matype .on')?.dataset.k || 'sma';
    if (next.macd.fast >= next.macd.slow) return err('MACD 快線週期要小於慢線');
    if (next.kd.os >= next.kd.ob) return err('KD 超賣線要小於超買線');
    store.set('indParams', diff(next));
    box.remove();
    onSave?.(getParams(store));
  });
}
