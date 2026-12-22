/* 온기(Ongi) PWA 서비스 워커 — 오프라인 앱 셸 캐시 (배포 하위 경로 /ongi/ · Capacitor 대응)
 * · 앱 셸(HTML·아이콘·manifest·빌드 정적 자산)을 캐시해 오프라인에서도 셸이 열리게 한다.
 * · /api/* (동적 데이터·인증)와 /uploads/* (사용자 업로드)는 절대 캐시하지 않는다.
 * · 모든 경로는 서비스 워커 자신의 위치(scope) 기준 상대 경로로 계산한다.
 */
const CACHE_VERSION = 'ongi-v1';
const SCOPE = new URL('./', self.location.href);
const urlOf = (rel) => new URL(rel, SCOPE).href;

const INDEX_URL = urlOf('index.html');
const PRECACHE = [
  urlOf('./'),
  INDEX_URL,
  urlOf('manifest.webmanifest'),
  urlOf('icons/icon-192.png'),
  urlOf('icons/icon-512.png'),
  urlOf('icons/apple-touch-icon.png'),
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' }))));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function isCacheable(url, request) {
  if (request.method !== 'GET') return false;
  if (url.origin !== self.location.origin) return false;
  if (!url.href.startsWith(SCOPE.href)) return false;
  const rel = url.href.slice(SCOPE.href.length);
  if (rel.startsWith('api/') || rel === 'api') return false;
  if (rel.startsWith('uploads/') || rel === 'uploads') return false;
  return true;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (!isCacheable(url, request)) return;

  /* 탐색 요청: 네트워크 우선, 실패 시 캐시된 앱 셸(index.html) 반환 */
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(CACHE_VERSION);
          cache.put(INDEX_URL, fresh.clone()).catch(() => {});
          return fresh;
        } catch {
          const cache = await caches.open(CACHE_VERSION);
          return (await cache.match(INDEX_URL)) || (await cache.match(urlOf('./'))) || Response.error();
        }
      })(),
    );
    return;
  }

  /* 정적 자산: 캐시 우선 + 백그라운드 업데이트(stale-while-revalidate) */
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(() => {});
          return res;
        })
        .catch(() => null);
      if (cached) return cached;
      const fresh = await network;
      return fresh || Response.error();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
