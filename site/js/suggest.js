// 股票輸入建議：每打一個字就在輸入框下方列出可能的股票（代號開頭優先，其次名稱包含）
// attachSuggest(input, { source: async () => [{ code, name, sub }], onPick(item), max })
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function matchStocks(list, kw, max = 10) {
  const q = kw.trim().toUpperCase();
  if (!q) return [];
  return list
    .filter((x) => x.code.toUpperCase().startsWith(q) || (x.name || '').toUpperCase().includes(q))
    .sort((a, b) => (b.code.toUpperCase().startsWith(q) - a.code.toUpperCase().startsWith(q))
      || (b.code.toUpperCase() === q) - (a.code.toUpperCase() === q) || a.code.length - b.code.length || a.code.localeCompare(b.code))
    .slice(0, max);
}

export function attachSuggest(input, { source, onPick, max = 10 }) {
  const wrap = input.parentElement;
  if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
  const box = document.createElement('div');
  box.className = 'suggest sug-inline';
  box.hidden = true;
  input.insertAdjacentElement('afterend', box);
  input.setAttribute('autocomplete', 'off');
  let items = [], sel = -1, cache = null, picking = false, blurT = 0;
  const close = () => { box.hidden = true; sel = -1; };
  const show = () => {
    if (!items.length) return close();
    box.style.top = `${input.offsetTop + input.offsetHeight + 4}px`;
    box.innerHTML = items.map((s, i) => `<div class="sug ${i === sel ? 'sel' : ''}" data-i="${i}"><b>${esc(s.code)}</b> ${esc(s.name)}${s.sub ? `<small class="muted">${esc(s.sub)}</small>` : ''}</div>`).join('');
    box.hidden = false;
  };
  const pick = (i) => {
    const it = items[i];
    if (!it) return;
    picking = true;
    close();
    onPick(it);
    picking = false;
  };
  input.addEventListener('input', async () => {
    clearTimeout(blurT); // 先前失焦排定的關閉，不能把剛打開的清單關掉
    if (picking) return;
    cache ??= await source().catch(() => []);
    // 已經是「代號 名稱」的完整選項時不再列出
    const v = input.value;
    if (cache.some((x) => v === `${x.code} ${x.name}`)) return close();
    items = matchStocks(cache, v, max);
    sel = -1;
    show();
  });
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); show(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); show(); e.preventDefault(); }
    else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); pick(sel); }
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  // mousedown／touchstart 在輸入框失去焦點前觸發，點選才不會被關掉
  box.addEventListener('mousedown', (e) => { const el = e.target.closest('[data-i]'); if (el) { e.preventDefault(); pick(+el.dataset.i); } });
  input.addEventListener('blur', () => { blurT = setTimeout(close, 150); });
  input.addEventListener('focus', () => clearTimeout(blurT));
  return { close };
}
