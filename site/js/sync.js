// 跨裝置同步：把使用者資料存到使用者自己的「私人」GitHub 儲存庫（twstock-settings.json）。
// 每台裝置第一次輸入 GitHub 存取金鑰，之後自動讀寫同一份檔案。
// 同步範圍：storage.js 管理的所有使用者資料（新功能用 store.set 存的資料會自動納入）。
// 合併規則：每一項資料各自記錄最後修改時間，較新的一方為準；雲端資料若是舊版格式，先轉換再合併。
import { COLLECTIONS, LOCAL_ONLY, SCHEMA, mergeColl, migrate, raw, userData } from './storage.js';

const FILE = 'twstock-settings.json';
const API = 'https://api.github.com';

let cfg = raw.get('syncCfg', null);
let sha = null;
let timer = null;
let status = { state: cfg ? 'idle' : 'off', msg: '', at: raw.get('syncAt', null) };
const listeners = new Set();

export const getConfig = () => (cfg ? { owner: cfg.owner, repo: cfg.repo } : null);
export const getStatus = () => status;
export const onStatus = (f) => { listeners.add(f); return () => listeners.delete(f); };
function setStatus(state, msg = '') {
  status = { ...status, state, msg };
  listeners.forEach((f) => f(status));
}

export const enc = (s) => btoa(unescape(encodeURIComponent(s)));
export const dec = (b) => decodeURIComponent(escape(atob(b.replace(/\s/g, ''))));

function errText(code) {
  if (code === 401) return '存取金鑰無效或已過期，請重新產生後再輸入';
  if (code === 403) return '金鑰權限不足：請確認 Repository permissions 的 Contents 設為「Read and write」';
  if (code === 404) return '找不到儲存庫：請確認帳號與儲存庫名稱，以及金鑰有選到這個儲存庫';
  return `GitHub 回應錯誤（${code}）`;
}

async function gh(path, opts = {}) {
  try {
    return await fetch(`${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
      ...opts,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new Error('無法連線到 GitHub（請確認網路；Claude 的預覽頁不允許外部連線，請在你的 GitHub Pages 網址使用）');
  }
}

// 本機資料與每項的修改時間。fill=true 時，同步啟用前就存在（沒有時間戳）的資料給最小時間戳 1；
// 合併時用 fill=false，讓「從未同步過」的本機資料讓位給雲端版本
function snapshot(fill = true) {
  const data = userData();
  const ts = raw.get('syncTs', {});
  if (!fill) return { data, ts };
  let filled = false;
  for (const k of Object.keys(data)) if (!ts[k]) { ts[k] = 1; filled = true; }
  if (filled) raw.set('syncTs', ts);
  return { data, ts };
}

// 雲端／備份檔的內容 → 目前版本格式
function normalize(file) {
  if (!file) return null;
  const from = file.schema ?? 0;
  return { data: migrate(file.data || {}, from), ts: file.ts || {} };
}

async function pull() {
  const r = await gh(`/contents/${FILE}`);
  if (r.status === 404) { sha = null; return null; } // 檔案還不存在（第一次同步）
  if (!r.ok) throw new Error(errText(r.status));
  const j = await r.json();
  sha = j.sha;
  try { return normalize(JSON.parse(dec(j.content))); } catch { return null; }
}

// 兩份紀錄清單內容是否相同（不管順序）
function sameColl(a = {}, b = {}) {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  if (ka.length !== kb.length) return false;
  return ka.every((id) => b[id] && JSON.stringify(a[id]) === JSON.stringify(b[id]));
}

function merge(remote) {
  const loc = snapshot(false);
  const rdata = remote?.data || {}, rts = remote?.ts || {};
  const ts = { ...loc.ts };
  let changedLocal = false, needPush = !remote;
  const keys = new Set([...Object.keys(loc.data), ...Object.keys(rdata)]);
  for (const k of keys) {
    if (LOCAL_ONLY.has(k)) continue;
    const inL = k in loc.data, inR = k in rdata;
    const lt = loc.ts[k] || 0, rt = rts[k] || 0;
    if (COLLECTIONS.has(k)) { // 紀錄清單：逐筆合併，雙方的新紀錄都保留
      const m = mergeColl(loc.data[k], rdata[k]);
      if (!sameColl(m, loc.data[k])) { raw.set(k, m); changedLocal = true; }
      if (!sameColl(m, rdata[k])) needPush = true;
      ts[k] = Math.max(rt, lt, 1);
      continue;
    }
    if (inR && (!inL || rt > lt)) {
      if (JSON.stringify(rdata[k]) !== JSON.stringify(loc.data[k])) changedLocal = true;
      raw.set(k, rdata[k]);
      ts[k] = Math.max(rt, lt, 1);
    } else if (inL && (!inR || (lt > rt && lt > 0))) {
      needPush = true;
    }
  }
  raw.set('syncTs', ts);
  return { changedLocal, needPush };
}

async function push() {
  const { data, ts } = snapshot();
  const content = JSON.stringify({ app: 'twstock', schema: SCHEMA, updated: new Date().toISOString(), data, ts }, null, 1);
  const r = await gh(`/contents/${FILE}`, {
    method: 'PUT',
    body: JSON.stringify({ message: `同步設定 ${new Date().toISOString().slice(0, 16)}`, content: enc(content), ...(sha ? { sha } : {}) }),
  });
  if (r.status === 409 || r.status === 422) return 'conflict'; // 其他裝置剛好也寫入
  if (!r.ok) throw new Error(errText(r.status));
  sha = (await r.json()).content.sha;
  return 'ok';
}

let running = null;
export async function syncNow() {
  if (!cfg) return { changedLocal: false };
  if (running) return running;
  running = (async () => {
    setStatus('syncing');
    try {
      let m = merge(await pull());
      if (m.needPush && (await push()) === 'conflict') {
        const m2 = merge(await pull());
        m = { changedLocal: m.changedLocal || m2.changedLocal };
        await push();
      }
      status.at = new Date().toISOString();
      raw.set('syncAt', status.at);
      setStatus('ok');
      return m;
    } catch (e) {
      setStatus('error', e.message);
      throw e;
    } finally {
      running = null;
    }
  })();
  return running;
}

// store.set 之後呼叫：記錄修改時間，1.5 秒後自動上傳
export function localChanged(k) {
  if (LOCAL_ONLY.has(k)) return;
  const ts = raw.get('syncTs', {});
  ts[k] = Date.now();
  raw.set('syncTs', ts);
  if (!cfg) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow().catch(() => {}), 1500);
}

export async function connect({ owner, repo, token }) {
  cfg = { owner: owner.trim(), repo: repo.trim(), token: token.trim() };
  try {
    const r = await gh('');
    if (!r.ok) throw new Error(errText(r.status));
    const info = await r.json();
    if (!info.private) throw new Error(`「${cfg.repo}」是公開儲存庫，自選股會被所有人看到。請改用私人（Private）儲存庫`);
  } catch (e) {
    cfg = null;
    throw e;
  }
  raw.set('syncCfg', cfg);
  sha = null;
  return syncNow();
}

export function disconnect() {
  cfg = null;
  sha = null;
  clearTimeout(timer);
  raw.del('syncCfg');
  raw.del('syncAt');
  status = { state: 'off', msg: '', at: null };
  listeners.forEach((f) => f(status));
}

// ---------------- 讀取私人儲存庫裡的美股資料（usdata 分支） ----------------
// 美股資料只能自己看（Massive 免費方案是個人授權），所以存在私人儲存庫，用同步金鑰讀取。
export async function readPrivate(path, ref = 'usdata') {
  if (!cfg) throw new Error('美股資料存在你的私人儲存庫：請先到「設定」連接跨裝置同步，再依說明完成美股設定');
  let r;
  try {
    r = await fetch(`${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch {
    throw new Error('無法連線到 GitHub 讀取美股資料（請確認網路）');
  }
  if (r.status === 404) {
    throw new Error(path.includes('/stock/') ? '查無此股票的資料'
      : '私人儲存庫裡還沒有美股資料：請確認已完成美股設定，並在私人儲存庫的 Actions 執行過一次「美股資料更新」');
  }
  if (!r.ok) throw new Error(errText(r.status));
  return r.json();
}

// ---------------- 匯出／匯入（檔案或代碼） ----------------

export function backupObject() {
  return { app: 'twstock', schema: SCHEMA, exported: new Date().toISOString(), data: userData() };
}

export function exportCode() {
  return enc(JSON.stringify(backupObject()));
}

// 接受：備份檔內容（JSON 文字）、備份代碼，或舊版代碼格式；回傳匯入的項目數
export function importText(text) {
  const t = (text || '').trim();
  let obj;
  try { obj = JSON.parse(t); } catch { obj = JSON.parse(dec(t)); }
  if (!obj || typeof obj !== 'object' || !obj.data) throw new Error('格式不正確');
  const from = obj.schema ?? (obj.v ? 0 : 0);
  const data = migrate(obj.data, from);
  const now = Date.now();
  const ts = raw.get('syncTs', {});
  let n = 0;
  for (const [k, v] of Object.entries(data)) {
    if (LOCAL_ONLY.has(k)) continue;
    raw.set(k, COLLECTIONS.has(k) ? mergeColl(raw.get(k, {}), v) : v);
    ts[k] = now;
    n++;
  }
  raw.set('syncTs', ts);
  if (cfg) syncNow().catch(() => {});
  return n;
}
