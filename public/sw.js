/* MailSuite service worker (PLAN §12.2).
   - App shell: stale-while-revalidate, versioned cache.
   - API GET /api/threads, /api/messages, /api/search: network-first, cache fallback (read-only offline).
   - Never cached: /api/auth/*, POST/PUT/PATCH/DELETE, /setup/*, /api/webhooks/*.
   - Offline compose queue lives in the page (localStorage outbox) and flushes on 'online'.
*/
const VERSION = "mailsuite-v1";
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;
const SHELL_URLS = ["/", "/app/inbox", "/app/calendar", "/app/bookings", "/logo.svg", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

function isCacheableApi(url) {
  return (
    url.pathname.startsWith("/api/threads") ||
    url.pathname.startsWith("/api/messages") ||
    url.pathname.startsWith("/api/search") ||
    url.pathname.startsWith("/api/mailboxes")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/auth") || url.pathname.startsWith("/setup") || url.pathname.startsWith("/api/webhooks")) return;

  if (isCacheableApi(url)) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(DATA).then((cache) => cache.put(request, copy));
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit ?? new Response(JSON.stringify({ error: "offline", offline: true }), { status: 503, headers: { "Content-Type": "application/json" } }))),
    );
    return;
  }

  if (request.mode === "navigate" || url.pathname.startsWith("/_next/static") || url.pathname.startsWith("/icons") || url.pathname === "/logo.svg") {
    event.respondWith(
      caches.match(request).then((hit) => {
        const network = fetch(request)
          .then((res) => {
            const copy = res.clone();
            caches.open(SHELL).then((cache) => cache.put(request, copy));
            return res;
          })
          .catch(() => hit ?? caches.match("/app/inbox"));
        return hit ?? network;
      }),
    );
  }
});

self.addEventListener("push", (event) => {
  let data = { title: "New email", body: "", url: "/app/inbox" };
  try { data = { ...data, ...event.data.json() }; } catch { /* keep defaults */ }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: data.url },
      tag: data.tag || "mailsuite-mail",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/app/inbox";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) { client.navigate(url); return client.focus(); }
      }
      return self.clients.openWindow(url);
    }),
  );
});
