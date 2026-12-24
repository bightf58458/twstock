// 使用者資料的唯一存取入口。
//
// 規則（之後新增任何需要儲存的功能都照這個做）：
// 1. 一律用 app.js 的 store.get / store.set 讀寫，名稱自動加上「twstock.」前綴。
//    → 這樣存的資料會「自動」跨裝置同步、匯出、匯入，不需要另外登記。
// 2. 只屬於這台裝置、不該同步的東西（例如同步金鑰），加進 LOCAL_ONLY。
// 3. 改版若要更改既有資料的名稱或格式：SCHEMA 加 1，並在 MIGRATIONS 寫一個轉換函式，
//    把舊格式轉成新格式。開啟網站、從雲端拉取、匯入舊備份時都會自動套用，舊資料不會不見。
// 4. 不認得的資料（例如較新版本才有的設定）一律原樣保留，不刪除。
// 6. 台股、美股各自一份的資料，美股名稱加「@us」（見 market.js 的 PER_MARKET），一樣自動同步。
// 5. 會在多台裝置各自新增的「紀錄清單」（例如資產記帳），存成 { id: 紀錄 }，每筆帶 u（最後修改時間），
//    刪除時保留 { id, u, del: 1 }，並把名稱加進 COLLECTIONS → 同步、匯入時逐筆合併，兩台裝置各記一筆都不會互相蓋掉。

export const PFX = 'twstock.';
export const SCHEMA = 1;

// 只存在本機、不同步也不匯出的項目
export const LOCAL_ONLY = new Set(['syncCfg', 'syncTs', 'syncAt', 'schema']);

// 逐筆合併的紀錄清單
export const COLLECTIONS = new Set(['pfTx', 'pfTx@us']); // 美股記帳存在 'pfTx@us'（見 market.js）
export function mergeColl(a, b) {
  const out = { ...(a || {}) };
  for (const [id, r] of Object.entries(b || {})) {
    if (!r) continue;
    if (!out[id] || (r.u || 0) > (out[id].u || 0)) out[id] = r;
  }
  return out;
}

// 改版遷移：MIGRATIONS[n] 把第 n-1 版的資料轉成第 n 版。data 是 { 名稱: 值 }，回傳新的物件。
const MIGRATIONS = {
  // 第 1 版：清掉舊版自選頁篩選、產業別切換留下的設定（功能已移除）
  1: (d) => {
    const out = { ...d };
    for (const k of ['watchFilter', 'watchFilters', 'watchMode', 'secGroup']) delete out[k];
    return out;
  },
};

const raw = {
  get(k, d) { try { const v = localStorage.getItem(PFX + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch { /* 無痕模式等 */ } },
  del(k) { try { localStorage.removeItem(PFX + k); } catch { /* ignore */ } },
};
export { raw };

// 目前本機所有「要同步」的資料
export function userKeys() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PFX)) {
        const name = k.slice(PFX.length);
        if (!LOCAL_ONLY.has(name)) out.push(name);
      }
    }
  } catch { /* ignore */ }
  return out.sort();
}

export function userData() {
  const data = {};
  for (const k of userKeys()) data[k] = raw.get(k);
  return data;
}

// 把第 from 版的資料轉到目前版本
export function migrate(data, from = 0) {
  let d = { ...(data || {}) };
  for (let v = (from || 0) + 1; v <= SCHEMA; v++) if (MIGRATIONS[v]) d = MIGRATIONS[v](d);
  return d;
}

// 開啟網站時：本機資料若是舊版格式就先轉換
export function upgradeLocal() {
  const from = raw.get('schema', 0);
  if (from >= SCHEMA) return;
  const before = userData();
  const after = migrate(before, from);
  for (const k of Object.keys(before)) if (!(k in after)) raw.del(k);
  for (const [k, v] of Object.entries(after)) if (JSON.stringify(v) !== JSON.stringify(before[k])) raw.set(k, v);
  raw.set('schema', SCHEMA);
}
