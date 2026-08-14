/**
 * Service Worker — App Shell Caching + Player Proxy for FantasyFlix PWA
 *
 * Two responsibilities:
 * 1. Cache the app shell (HTML, CSS, JS) for offline-capable startup.
 * 2. Proxy embedded player URLs: fetch the provider's HTML, inject ad-blocking
 *    same-origin content so the iframe works like a native WebView.
 */

const CACHE_NAME = 'fantasyflix-v3';
const SHELL_ASSETS = ['/', '/index.html'];
// ─── Install ─────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

// ─── Activate — clean old caches ─────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ─── Fetch ───────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // ── Player Proxy ──
  // URLs like /proxy-player?url=<encodedEmbedUrl> are intercepted here.
  // We fetch the provider's page, inject our ad-blocking script, and serve
  // the result as same-origin HTML. This makes the iframe behave like the
  // native app's WebView with injectedJavaScript.
  const url = new URL(request.url);
  
  if (url.pathname === '/proxy-api') {
    const targetUrl = url.searchParams.get('url');
    if (!targetUrl) return;
    
    event.respondWith(
      fetch(targetUrl, {
        method: request.method,
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
          'Accept': request.headers.get('Accept') || '*/*',
          'Content-Type': request.headers.get('Content-Type') || 'application/json',
        },
        body: request.method === 'POST' ? request.body : undefined
      }).then(response => {
        const headers = new Headers(response.headers);
        headers.set('Access-Control-Allow-Origin', '*');
        return new Response(response.body, { status: response.status, headers });
      }).catch(() => new Response('Proxy API Error', { status: 500 }))
    );
    return;
  }



  // Skip non-GET and API calls
  if (request.method !== 'GET') return;
  if (
    request.url.includes('/api/') ||
    request.url.includes('firestore.googleapis.com') ||
    request.url.includes('tmdb-proxy') ||
    request.url.includes('api.themoviedb.org') ||
    request.url.includes('graphql.anilist.co')
  ) {
    return;
  }

  // Navigation requests — network first, fallback to cache
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/index.html')));
    return;
  }

  // Static assets — cache first, then network
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
