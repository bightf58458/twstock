// 台股／美股切換。目前市場存在 store 的 'mkt'（會跨裝置同步）。
// 每個市場各自一份的資料（自選、資產紀錄、資產設定…），美股的名稱自動加上「@us」，
// 例如 'watch' → 'watch@us'，同樣會跨裝置同步、匯出匯入（規則見 storage.js）。
import { raw } from './storage.js';

// 網址加 ?mkt=us 或 ?mkt=tw 也可以直接指定（例如把美股頁加到書籤）
const forced = new URLSearchParams(location.search).get('mkt');
if (forced === 'us' || forced === 'tw') raw.set('mkt', forced);
export const MKT = raw.get('mkt', 'tw') === 'us' ? 'us' : 'tw';
export const isUS = MKT === 'us';

// 依市場分開儲存的項目
export const PER_MARKET = new Set(['watch', 'watchGroups', 'watchSort', 'pfTx', 'pfCfg', 'pfSort', 'pfClSort', 'pfOrder', 'pfGroups', 'pfBench',
  'scSel', 'scMode', 'idxPane', 'ixMaOn', 'alertSeen']);
export const mkKey = (k) => (isUS && PER_MARKET.has(k) ? `${k}@us` : k);

// 介面文字
export const U = isUS
  ? { vol: '千股', cur: '美元', yi: '億美元', name: '美股' }
  : { vol: '張', cur: '元', yi: '億', name: '台股' };

// 美股預設自選
export const DEFAULT_WATCH = isUS ? ['AAPL', 'NVDA', 'MSFT', 'TSLA', 'SPY'] : ['2330', '2317', '2454', '0050', '6488'];
