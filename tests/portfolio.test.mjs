// 資產計算測試：node tests/portfolio.test.mjs
import assert from 'node:assert/strict';
const P = await import('../site/js/portfolio.js');
// localStorage shim for storage.js
globalThis.localStorage = { _m: new Map(), get length() { return this._m.size; }, key(i) { return [...this._m.keys()][i]; }, getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } };
const S = await import('../site/js/storage.js');

// fees
let f = P.calcFees({ disc: 0.28 }, { side: 'buy', code: '2330', price: 1000, qty: 1000 });
assert.equal(f.fee, Math.floor(1e6 * 0.001425 * 0.28)); assert.equal(f.tax, 0);
f = P.calcFees({}, { side: 'sell', code: '2330', price: 10, qty: 1000 });
assert.equal(f.fee, 20); assert.equal(f.tax, 30);
f = P.calcFees({}, { side: 'sell', code: '0050', price: 100, qty: 1000 }); assert.equal(f.tax, 100);
f = P.calcFees({}, { side: 'sell', code: '2330', price: 100, qty: 1000, dayTrade: true }); assert.equal(f.tax, 150);
f = P.calcFees({}, { side: 'buy', code: '2330', price: 50, qty: 10 }); assert.equal(f.fee, 1); // 零股最低 1 元

// avg cost & realized
const coll = {
  a: { id: 'a', type: 'buy', date: '2026-01-02', code: 'X', qty: 1000, price: 100, fee: 142 },
  b: { id: 'b', type: 'buy', date: '2026-02-02', code: 'X', qty: 1000, price: 120, fee: 171 },
  c: { id: 'c', type: 'sell', date: '2026-03-02', code: 'X', qty: 500, price: 130, fee: 92, tax: 195 },
  d: { id: 'd', type: 'div', date: '2026-04-02', code: 'X', cash: 3000, sh: 150, fee: 10 },
  e: { id: 'e', type: 'cash', date: '2026-01-01', amount: 500000 },
  z: { id: 'z', del: 1, u: 5 },
};
const L = P.activeList(coll);
assert.deepEqual(L.map((t) => t.id), ['e', 'a', 'b', 'c', 'd']);
const r = P.compute(L);
const totalCost = 100000 + 142 + 120000 + 171;
const avg = totalCost / 2000;
assert.equal(r.realized[0].pnl, (65000 - 92 - 195) - Math.round(avg * 500));
assert.equal(r.pos.X.qty, 1500 + 150);
assert.equal(r.pos.X.cost, totalCost - Math.round(avg * 500));
assert.equal(r.cash, 500000 - 100142 - 120171 + (65000 - 287) + 2990);
const rows = P.holdings(r, () => ({ close: 125, chg: 2 }), { netUnreal: false });
assert.equal(rows[0].mv, 125 * 1650); assert.equal(rows[0].today, 3300);
const sm = P.summary(r, rows);
assert.equal(sm.total, r.cash + 125 * 1650); assert.equal(sm.principal, 500000);
// oversell warning
const r2 = P.compute(P.activeList({ a: coll.a, s: { id: 's', type: 'sell', date: '2026-01-05', code: 'X', qty: 2000, price: 100, fee: 0, tax: 0 } }));
assert.equal(r2.warn.length, 1); assert.equal(r2.pos.X.qty, 0);
// qtyAt
assert.equal(P.qtyAt(L, 'X', '2026-02-01'), 1000);
// history
const h = P.history(L, { X: [['2026-01-02', 100], ['2026-02-02', 120], ['2026-03-02', 130], ['2026-04-02', 128]] });
assert.equal(h.length, 4); assert.equal(h[0].base, 500000); assert.equal(h[0].v, 500000 - 100142 + 100000);
assert.equal(h.at(-1).v, r.cash + 1650 * 128);

// collection merge
const A = { x: { id: 'x', u: 1, v: 'a' }, y: { id: 'y', u: 5, v: 'a' } };
const B = { x: { id: 'x', u: 3, v: 'b' }, y: { id: 'y', u: 2, v: 'b' }, w: { id: 'w', u: 1 } };
const M = S.mergeColl(A, B);
assert.equal(M.x.v, 'b'); assert.equal(M.y.v, 'a'); assert.ok(M.w);
console.log('portfolio tests ok');

// 自動登記股利
{
  const base = {
    a: { id: 'a', u: 1, type: 'buy', date: '2026-01-02', code: 'X', name: 'X股', qty: 2000, price: 100, fee: 0 },
    b: { id: 'b', u: 1, type: 'sell', date: '2026-05-02', code: 'X', qty: 2000, price: 100, fee: 0, tax: 0 },
  };
  const dd = { X: [['2025-12-01', 1, 0], ['2026-03-10', 2.5, 50], ['2026-06-10', 3, 0], ['2027-01-10', 9, 0]], Y: [['2026-03-10', 1, 0]] };
  let out = P.autoDividends(base, dd, {}, '2026-12-22');
  assert.equal(out.length, 2); // 3 月配的 100 股在 5 月賣出後仍持有 → 6 月也有股利
  const r1 = out[0];
  assert.equal(out[1].hq, 100); assert.equal(r1.name, 'X股');
  assert.equal(r1.id, 'ad-X-2026-03-10'); assert.equal(r1.cash, 5000); assert.equal(r1.sh, 100); assert.equal(r1.hq, 2000); assert.equal(r1.fee, 10);
  // 寫入後再跑：不再變動
  const c2 = { ...base, [r1.id]: { ...r1, u: 2 }, [out[1].id]: { ...out[1], u: 2 } };
  assert.equal(P.autoDividends(c2, dd, {}, '2026-12-22').length, 0);
  // 配股讓之後的持股增加：6 月前沒賣的話，6 月除息以 2100 股計
  const c3 = { a: base.a, [r1.id]: { ...r1, u: 2 } };
  out = P.autoDividends(c3, dd, {}, '2026-12-22');
  assert.equal(out.find((x) => x.id === 'ad-X-2026-06-10').hq, 2100);
  // 使用者刪除：不再加回；使用者修改：不覆蓋
  assert.equal(P.autoDividends({ ...base, [r1.id]: { id: r1.id, u: 3, del: 1 } }, dd, {}, '2026-12-22').length, 0); // 沒有配股，6 月也就沒有
  assert.equal(P.autoDividends({ ...c2, [r1.id]: { ...r1, cash: 4999, ed: 1, u: 3 } }, dd, {}, '2026-12-22').length, 0);
  // 已手動記過：不重複；若買進紀錄被刪，自動紀錄撤銷
  assert.equal(P.autoDividends({ ...base, m: { id: 'm', u: 1, type: 'div', date: '2026-04-15', code: 'X', cash: 5000 } }, dd, {}, '2026-12-22').length, 0);
  const gone = P.autoDividends({ [r1.id]: { ...r1, u: 2 }, a: { id: 'a', u: 5, del: 1 } }, dd, {}, '2026-12-22');
  assert.equal(gone.length, 1); assert.equal(gone[0].del, 1); assert.equal(gone[0].auto, 1);
  // 二代健保
  assert.equal(P.divFee({}, 30000, 0), 10 + Math.round(30000 * 0.0211));
}
// 時間加權報酬：中途加碼不影響報酬率
{
  const h = [{ d: '1', v: 100, f: 100, inc: 0 }, { d: '2', v: 110, f: 0, inc: 0 }, { d: '3', v: 220, f: 100, inc: 0 }, { d: '4', v: 242, f: 0, inc: 0 }];
  const t = P.twr(h);
  assert.ok(Math.abs(t.at(-1).idx - 1.21 * (220 / 210)) < 1e-9);
  const tr = P.totalReturn([['a', 100], ['b', 98]], [['b', 2, 0]]);
  assert.equal(tr[1][1], 1);
  const x = P.xirr([['2025-01-01', -100], ['2026-01-01', 110]]);
  assert.ok(Math.abs(x - 0.1) < 1e-4);
}
console.log('auto dividend / twr / xirr ok');

// 技術指標參數：與預設合併、範圍檢查
{
  const Pm = await import('../site/js/params.js');
  const st = (v) => ({ get: () => v });
  let p = Pm.getParams(st({ kd: { n: 14, k: 999 }, ma: { n: [8], type: 'ema' }, macd: { fast: 30, slow: 26 }, foo: 1 }));
  assert.equal(p.kd.n, 14); assert.equal(p.kd.k, 3); assert.deepEqual(p.ma.n, [8, 10, 20, 60, 120]); assert.equal(p.ma.type, 'ema');
  assert.equal(p.macd.fast, 12); assert.equal(p.macd.slow, 26);
  p = Pm.getParams(st(null)); assert.deepEqual(p, Pm.DEFAULTS);
  const I = await import('../site/js/indicators.js');
  const bars = Array.from({ length: 30 }, (_, i) => ({ high: 10 + i % 7, low: 8 + i % 5, close: 9 + i % 6 }));
  assert.deepEqual(I.kd(bars), I.kd(bars, 9, 3, 3));
}
console.log('indicator params ok');
