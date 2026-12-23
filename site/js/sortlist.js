// 清單排序（自選、資產庫存共用）：一般欄位、依族群分組、手動拖曳。
// 排序方式存在 store（跨裝置同步）：{ k: 欄位, dir: 1 遞增／-1 遞減 }；手動順序另存代號陣列。
import { esc } from './format.js';

const $ = (s, el = document) => el.querySelector(s);

// 股票的主要族群：細分族群第一個，沒有就用產業別
export const groupOf = (q) => (q?.[8]?.[0]) || q?.[2] || '其他';

// opts: [[key, 名稱, 預設方向]]，'manual' 與 'group' 為特殊項目
export function sortBarHTML(id, opts, st, editing) {
  const cur = opts.find((o) => o[0] === st.k) || opts[0];
  const dirable = st.k !== 'manual' && st.k !== 'group';
  return `<div class="sortbar" id="${id}">
    <label class="sortsel"><span class="muted">排序</span><select>${opts.map(([k, n]) => `<option value="${k}" ${k === cur[0] ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${dirable ? `<button class="btn ghost sdir" title="切換遞增／遞減" aria-label="切換排序方向">${st.dir > 0 ? '↑ 小到大' : '↓ 大到小'}</button>` : ''}
    ${st.k === 'manual' || st.k === 'group' ? `<button class="btn ${editing ? 'primary' : 'ghost'} sedit">${editing ? '完成' : '調整順序'}</button>` : ''}
  </div>`;
}

export function bindSortBar(id, opts, st, onChange) {
  const el = $('#' + id);
  if (!el) return;
  el.querySelector('select').addEventListener('change', (e) => {
    const o = opts.find((x) => x[0] === e.target.value);
    onChange({ k: o[0], dir: o[2] ?? 1 }, false);
  });
  el.querySelector('.sdir')?.addEventListener('click', () => onChange({ ...st, dir: -st.dir }, false));
  el.querySelector('.sedit')?.addEventListener('click', () => onChange(st, 'toggle'));
}

// 依排序方式排列；group 模式下回傳時保證同族群相鄰（族群依手動順序第一次出現的位置或名稱排）
// get(code, key) 取得欄位值；manual 為手動順序
export function sortCodes(codes, st, get, manual, groupOrder = []) {
  const pos = new Map(manual.map((c, i) => [c, i]));
  const mpos = (c) => (pos.has(c) ? pos.get(c) : 1e6 + codes.indexOf(c));
  const byManual = (a, b) => mpos(a) - mpos(b);
  const xs = [...codes];
  if (st.k === 'manual') return xs.sort(byManual);
  if (st.k === 'group') {
    const gp = new Map(groupOrder.map((g, i) => [g, i]));
    const gname = (c) => get(c, 'group');
    const gk = (g) => (gp.has(g) ? gp.get(g) : 1e6);
    return xs.sort((a, b) => {
      const ga = gname(a), gb = gname(b);
      if (ga !== gb) return (gk(ga) - gk(gb)) || ga.localeCompare(gb, 'zh-Hant') * st.dir;
      return byManual(a, b);
    });
  }
  return xs.sort((a, b) => {
    const va = get(a, st.k), vb = get(b, st.k);
    if (va == null && vb == null) return byManual(a, b);
    if (va == null) return 1;
    if (vb == null) return -1;
    const r = typeof va === 'string' ? va.localeCompare(vb, 'zh-Hant') : va - vb;
    return r * st.dir || byManual(a, b);
  });
}

// 只調整 subset 這幾檔在 manual 中的相對順序（其他股票位置不動）
export function reorderSubset(manual, subset) {
  const set = new Set(subset);
  const out = manual.filter((c) => set.has(c)).length === subset.length ? [...manual] : [...manual, ...subset.filter((c) => !manual.includes(c))];
  const slots = out.map((c, i) => (set.has(c) ? i : -1)).filter((i) => i >= 0);
  slots.forEach((slot, k) => (out[slot] = subset[k]));
  return out;
}

// 手動拖曳：rows 為可拖曳的 <tr>（帶 data-code），拖曳把手為 .drag；也提供 ↑↓ 按鈕（.mv-up／.mv-dn）
// 族群模式下只能在同族群內移動，或拖曳族群標題列（data-group）移動整個族群
export function enableReorder(tbody, { onRows, onGroups } = {}) {
  const codesNow = () => [...tbody.querySelectorAll('tr[data-code]')].map((r) => r.dataset.code);
  const groupsNow = () => [...tbody.querySelectorAll('tr[data-group]')].map((r) => r.dataset.group);
  const commit = (isGroup) => (isGroup ? onGroups?.(groupsNow(), codesNow()) : onRows?.(codesNow()));
  // 整個族群（標題列＋其下各列）
  const block = (head) => { const out = [head]; let n = head.nextElementSibling; while (n && !n.dataset.group) { out.push(n); n = n.nextElementSibling; } return out; };
  const sameGroup = (a, b) => (a?.dataset.g ?? null) === (b?.dataset.g ?? null);
  tbody.addEventListener('click', (e) => {
    const b = e.target.closest('.mv-up, .mv-dn');
    if (!b) return;
    e.stopPropagation();
    const tr = b.closest('tr');
    const up = b.classList.contains('mv-up');
    if (tr.dataset.group) {
      const heads = [...tbody.querySelectorAll('tr[data-group]')];
      const i = heads.indexOf(tr), j = up ? i - 1 : i + 1;
      if (j < 0 || j >= heads.length) return;
      const mine = block(tr), other = block(heads[j]);
      if (up) other[0].before(...mine); else other.at(-1).after(...mine);
      commit(true);
    } else {
      const sib = up ? tr.previousElementSibling : tr.nextElementSibling;
      if (!sib || !sib.dataset.code || !sameGroup(sib, tr)) return;
      if (up) sib.before(tr); else sib.after(tr);
      commit(false);
    }
    b.focus();
  });
  let drag = null;
  const move = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    // 接近畫面上下緣時自動捲動
    if (e.clientY < 90) window.scrollBy(0, -12); else if (e.clientY > innerHeight - 90) window.scrollBy(0, 12);
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('tr');
    if (!over || drag.items.includes(over) || over.parentElement !== tbody) return;
    const r = over.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    if (drag.isGroup) {
      let head = over;
      while (head && !head.dataset.group) head = head.previousElementSibling;
      if (!head || drag.items.includes(head)) return;
      const blk = block(head);
      if (after || over !== head) blk.at(-1).after(...drag.items); else head.before(...drag.items);
    } else {
      if (!over.dataset.code || !sameGroup(over, drag.tr)) return;
      if (after) over.after(drag.tr); else over.before(drag.tr);
    }
  };
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.items.forEach((r) => r.classList.remove('dragging'));
    const g = drag.isGroup;
    drag = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    commit(g);
  };
  tbody.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.drag');
    if (!h) return;
    e.preventDefault();
    const tr = h.closest('tr');
    const isGroup = !!tr.dataset.group;
    drag = { tr, isGroup, items: isGroup ? block(tr) : [tr], id: e.pointerId };
    drag.items.forEach((r) => r.classList.add('dragging'));
    try { h.releasePointerCapture?.(e.pointerId); } catch { /* 觸控會自動綁定，放開才能偵測手指下的列 */ }
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
}

export const dragCell = (title = '拖曳或按箭頭調整順序') => `<td class="dragc"><span class="drag" title="${title}" aria-hidden="true">⋮⋮</span><button class="mv-up" aria-label="上移">▲</button><button class="mv-dn" aria-label="下移">▼</button></td>`;
