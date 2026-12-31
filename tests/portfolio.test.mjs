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
f = P.calcFees({}, { side: 'buy', code: '2330', price: 50, qty: 10 }); assert.equal(f.fee, 20); // 零股也是最低 20 元
f = P.calcFees({ minFeeOdd: 1 }, { side: 'buy', code: '2330', price: 50, qty: 10 }); assert.equal(f.fee, 1); // 可自訂零股最低 1 元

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

// 出清紀錄（已實現損益）與歷史成本
{
  const L = P.activeList({
    a: { id: 'a', type: 'buy', date: '2026-01-02', code: 'X', name: 'X', qty: 1000, price: 100, fee: 100 },
    b: { id: 'b', type: 'div', date: '2026-02-01', code: 'X', cash: 3000, sh: 0, fee: 10 },
    c: { id: 'c', type: 'sell', date: '2026-03-02', code: 'X', qty: 1000, price: 110, fee: 110, tax: 330 },
    e: { id: 'e', type: 'div', date: '2026-03-20', code: 'X', cash: 500, sh: 0, fee: 0 }, // 出清後才入帳
    f: { id: 'f', type: 'buy', date: '2026-05-02', code: 'X', qty: 2000, price: 90, fee: 200 },
  });
  const r = P.compute(L);
  assert.equal(r.closed.length, 1);
  const k = r.closed[0];
  assert.equal(k.cost, 100100); assert.equal(k.proceeds, 110000 - 440); assert.equal(k.realized, 109560 - 100100);
  assert.equal(k.div, 2990 + 500); assert.equal(k.total, 9460 + 3490); assert.equal(k.days, 59);
  const p = r.pos.X; assert.equal(p.qty, 2000); assert.equal(p.cost, 180200);
  const h = P.holdings(r, () => ({ close: 95, chg: 0 }), { netUnreal: false })[0];
  assert.equal(h.avg, 90.1);
  assert.equal(h.histCost, 100100 + 180200 - 109560 - 3490); // 280300 - 113050 = 167250
  assert.equal(h.histPnl, 190000 - 167250);
  assert.equal(h.divAvg, 90.1); // 這一輪沒有股利
  assert.equal(r.cash, -100100 + 2990 + 109560 + 500 - 180200);
}
console.log('closed cycles ok');

// ---- 美股帳本：金額算到分、手續費依比例＋最低收費、沒有證交稅、股利預扣稅 ----
{
  P.setMoneyMode(true);
  const f = P.calcFees({ us: true, feeRate: 0.1, minFee: 1 }, { side: 'sell', code: 'AAPL', price: 187.43, qty: 3 });
  assert.equal(f.amt, 562.29); assert.equal(f.fee, 1); assert.equal(f.tax, 0);
  const g = P.calcFees({ us: true, feeRate: 0.1, minFee: 1 }, { side: 'buy', code: 'AAPL', price: 200.5, qty: 10 });
  assert.equal(g.fee, 2.01);
  assert.equal(P.divFee({ us: true, divTax: 30 }, 14.3, 0), 4.29);
  const r = P.compute([
    { id: 'a', type: 'buy', date: '2026-01-02', code: 'AAPL', qty: 3, price: 187.43, fee: 0 },
    { id: 'b', type: 'sell', date: '2026-02-02', code: 'AAPL', qty: 1, price: 200.11, fee: 0, tax: 0 },
  ]);
  assert.ok(Math.abs(r.pos.AAPL.cost - 374.86) < 1e-9, '剩下 2 股成本保留到分');
  // 股票分割／合併：自動登記、股數依比例、成本不變；股利依分割後股數、扣 30% 預扣稅
  const coll = { a: { id: 'a', type: 'buy', date: '2026-01-05', code: 'NVDA', qty: 6, price: 1200, fee: 0 },
    z: { id: 'z', type: 'buy', date: '2026-08-01', code: 'XYZ', qty: 25, price: 4, fee: 0 } };
  const sp = P.autoSplits(coll, { NVDA: [['2026-06-10', 1, 10]], XYZ: [['2026-09-01', 10, 1]], AAPL: [['2026-03-01', 1, 4]] }, '2026-12-24');
  assert.equal(sp.length, 2, '沒持有的股票不登記');
  const c2 = { ...coll, ...Object.fromEntries(sp.map((r) => [r.id, r])) };
  const r2 = P.compute(P.activeList(c2));
  assert.equal(r2.pos.NVDA.qty, 60); assert.equal(r2.pos.NVDA.cost, 7200);
  assert.equal(r2.pos.XYZ.qty, 2.5); assert.equal(r2.splits.length, 2);
  const ad = P.autoDividends(c2, { NVDA: [['2026-09-10', 0.01, 0, '2026-10-01']] }, { us: true, divTax: 30 }, '2026-12-24');
  assert.equal(ad.length, 1); assert.equal(ad[0].hq, 60); assert.equal(ad[0].cash, 0.6); assert.equal(ad[0].fee, 0.18);
  // 使用者刪除分割紀錄後不再加回
  const c3 = { ...c2, [sp[0].id]: { id: sp[0].id, del: 1 } };
  assert.equal(P.autoSplits(c3, { NVDA: [['2026-06-10', 1, 10]] }, '2026-12-24').length, 0);
  // 資產走勢：分割前的市值用調整後股價 × 分割比例
  const h = P.history(P.activeList(c2).filter((t) => t.code === 'NVDA'), { NVDA: [['2026-01-05', 120], ['2026-06-09', 130], ['2026-06-10', 131]] });
  assert.equal(h[0].v, 7200); assert.equal(h[1].v, 7800); assert.equal(h[2].v, 7860);
  // 小數股：0.1 + 0.2 股全部賣出後持股要歸零（不留浮點誤差）
  const fr = P.compute(P.activeList({ a: { id: 'a', type: 'buy', date: '2026-01-02', code: 'VOO', qty: 0.1, price: 500, fee: 0 },
    b: { id: 'b', type: 'buy', date: '2026-01-03', code: 'VOO', qty: 0.2, price: 510, fee: 0 },
    c: { id: 'c', type: 'buy', date: '2026-01-04', code: 'VOO', qty: 0.12345, price: 520, fee: 0 },
    d: { id: 'd', type: 'sell', date: '2026-01-05', code: 'VOO', qty: 0.42345, price: 530, fee: 0 } }));
  assert.equal(fr.pos.VOO.qty, 0); assert.equal(fr.closed.length, 1);
  // 部分賣出也列入已實現（持有中）
  const pt = P.compute(P.activeList({ a: { id: 'a', type: 'buy', date: '2026-11-19', code: 'ANT', qty: 1, price: 109, fee: 0 },
    b: { id: 'b', type: 'buy', date: '2026-11-19', code: 'ANT', qty: 1, price: 95, fee: 0 },
    c: { id: 'c', type: 'buy', date: '2026-11-20', code: 'ANT', qty: 1, price: 85, fee: 0 },
    d: { id: 'd', type: 'sell', date: '2026-12-04', code: 'ANT', qty: 1, price: 122, fee: 0 } }));
  assert.equal(pt.closed.length, 0); assert.equal(pt.partial.length, 1);
  const pp = pt.partial[0];
  assert.equal(pp.open, true); assert.equal(pp.sellQty, 1); assert.equal(pp.holdQty, 2); assert.equal(pp.end, '2026-12-04');
  assert.equal(pp.cost, 96.33); assert.equal(+pp.realized.toFixed(2), 25.67); assert.equal(pp.proceeds, 122);
  // 合併後零股自動以現金買回：25 股遇 10 併 1 → 2.5 股，自動賣出 0.5 股（生效日收盤 40）
  const cc = { a: { id: 'a', type: 'buy', date: '2026-03-02', code: 'XYZ', qty: 25, price: 4, fee: 0 } };
  const sp2 = P.autoSplits(cc, { XYZ: [['2026-09-01', 10, 1]] }, '2026-12-24');
  const cc2 = { ...cc, ...Object.fromEntries(sp2.map((r) => [r.id, r])) };
  const priceOn = (c, d) => ({ date: d, close: 40 });
  const cil = P.autoCashInLieu(cc2, { XYZ: [['2026-09-01', 10, 1]] }, priceOn, '2026-12-24');
  assert.equal(cil.length, 1); assert.equal(cil[0].qty, 0.5); assert.equal(cil[0].price, 40); assert.equal(cil[0].type, 'sell');
  const cc3 = { ...cc2, ...Object.fromEntries(cil.map((r) => [r.id, r])) };
  const r3 = P.compute(P.activeList(cc3));
  assert.equal(r3.pos.XYZ.qty, 2); assert.equal(+r3.pos.XYZ.cost.toFixed(2), 80); // 成本 100 × 2/2.5
  assert.equal(+r3.realized[0].pnl.toFixed(2), 0); // 0.5 股成本 20、退款 20
  // 已有（或刪除過）就不再產生；分割（非合併）不產生；整數股不產生
  assert.equal(P.autoCashInLieu(cc3, { XYZ: [['2026-09-01', 10, 1]] }, priceOn, '2026-12-24').length, 0);
  assert.equal(P.autoCashInLieu({ ...cc2, ['cil-XYZ-2026-09-01']: { id: 'cil-XYZ-2026-09-01', del: 1 } }, { XYZ: [['2026-09-01', 10, 1]] }, priceOn, '2026-12-24').length, 0);
  const c30 = { a: { id: 'a', type: 'buy', date: '2026-03-02', code: 'XYZ', qty: 30, price: 4, fee: 0 } };
  const s30 = P.autoSplits(c30, { XYZ: [['2026-09-01', 10, 1]] }, '2026-12-24');
  assert.equal(P.autoCashInLieu({ ...c30, ...Object.fromEntries(s30.map((r) => [r.id, r])) }, { XYZ: [['2026-09-01', 10, 1]] }, priceOn, '2026-12-24').length, 0);
  // 分割也會產生零股：5 股遇 3 股分割成 2 股（2→3）→ 7.5 股，自動賣 0.5 股；分割前就有小數股的不處理
  const f5 = { a: { id: 'a', type: 'buy', date: '2026-03-02', code: 'ABC', qty: 5, price: 30, fee: 0 } };
  const fs5 = P.autoSplits(f5, { ABC: [['2026-09-01', 2, 3]] }, '2026-12-24');
  const fc5 = P.autoCashInLieu({ ...f5, ...Object.fromEntries(fs5.map((r) => [r.id, r])) }, { ABC: [['2026-09-01', 2, 3]] }, priceOn, '2026-12-24');
  assert.equal(fc5.length, 1); assert.equal(fc5[0].qty, 0.5); assert.ok(fc5[0].note.startsWith('分割後'));
  // 用金額買的小數股（例如每次買 100 美元）遇到 4 併 1：44.76744 股 → 11.19186 股，自動賣出 0.19186 股
  const g5 = { a: { id: 'a', type: 'buy', date: '2026-04-15', code: 'SCO', qty: 12.90322, price: 7.75, fee: 0 },
    b: { id: 'b', type: 'buy', date: '2026-04-30', code: 'SCO', qty: 15.19756, price: 6.58, fee: 0 },
    c: { id: 'c', type: 'buy', date: '2026-05-18', code: 'SCO', qty: 16.66666, price: 6, fee: 0 } };
  const gs5 = P.autoSplits(g5, { SCO: [['2026-05-28', 4, 1]] }, '2026-12-24');
  const gc5 = P.autoCashInLieu({ ...g5, ...Object.fromEntries(gs5.map((r) => [r.id, r])) }, { SCO: [['2026-05-28', 4, 1]] }, priceOn, '2026-12-24');
  assert.equal(gc5.length, 1); assert.equal(gc5[0].qty, 0.19186);
  P.setMoneyMode(false);
  console.log('us ledger ok');
}
