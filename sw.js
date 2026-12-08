/* 雙北市實體活動搜尋器 (TAIPEI-PULSE) — PWA Service Worker */
const CACHE_NAME = "tppulse-shell-v16";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles/app.css",
  "./js/store.js",
  "./js/supabase-client.js",
  "./js/app.js",
  "./manifest.json",
  "./assets/logo.jpg",
  "./assets/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // 永不快取登入路由、雲端資料庫與流量分析 API
  if (
    url.pathname.startsWith("/api/") ||
    url.hostname.includes("supabase.co") ||
    url.hostname.includes("line.me") ||
    url.hostname.includes("cloudflareinsights.com")
  ) {
    return;
  }

  // 同源靜態頁面與活動資料採用 Network-First（永遠優先拿最新每日活動，斷網時回退快取）
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match("./index.html")))
    );
  }
});
