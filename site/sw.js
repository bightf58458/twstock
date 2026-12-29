// 知富寶 Service Worker：讓網站可以「加入主畫面」像 App 一樣開啟，並在沒有網路時顯示上次的資料。
// 改版時請把 VERSION 改成和 js/app.js 的 APP_VERSION 一樣，舊快取會自動清掉。
// 版本號不變、只做小修改時，改 BUILD（例如日期）即可讓已安裝的 App 收到更新。
const VERSION = '1.3.2';
const BUILD = '20261229c';
const CACHE = `twstock-${VERSION}-${BUILD}`;
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'logo.svg',
  'js/app.js', 'js/assets.js', 'js/chart.js', 'js/data.js', 'js/demo.js', 'js/demo-us.js', 'js/us-stock.js', 'js/suggest.js', 'js/market.js', 'js/format.js', 'js/indicators.js',
  'js/params.js', 'js/portfolio.js', 'js/sortlist.js', 'js/storage.js', 'js/sync.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('twstock-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 同步用的 GitHub API 一律直接連網，不快取
  if (url.hostname === 'api.github.com') return;
  // 行情資料：先連網拿最新的，失敗（沒網路）才用上次的
  if (url.origin === location.origin && url.pathname.includes('/data/')) {
    e.respondWith(fetch(req).then((r) => { if (r.ok) caches.open(CACHE).then((c) => c.put(req, r.clone())); return r; })
      .catch(() => caches.match(req).then((r) => r || Response.error())));
    return;
  }
  // 網站本身與圖表元件：先用快取（開啟快），同時在背景更新
  if (url.origin === location.origin || url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: url.origin === location.origin });
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => null);
      return hit || (await net) || Response.error();
    }));
  }
});
