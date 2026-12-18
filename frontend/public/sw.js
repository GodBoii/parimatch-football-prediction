// Start navigation while the worker wakes up. Leave data, streams and assets
// to the browser so live scores stay fresh and hashed chunks use HTTP caching.
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await self.registration.navigationPreload?.enable();
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate" || event.request.method !== "GET") return;
  event.respondWith(navigate(event));
});

async function navigate(event) {
  try {
    return (await event.preloadResponse) ?? await fetch(event.request);
  } catch {
    return new Response(`<!doctype html>
      <html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Touchline is offline</title>
      <style>
        body { background:#0d1525; color:#f2f7ff; font:1rem/1.5 system-ui; padding:12vh 6vw }
        a { display:inline-block; padding:12px 20px; background:#62ccff; color:#092341;
            border-radius:15px; font-weight:700; text-decoration:none }
      </style>
      <main><h1>Touchline is offline</h1>
      <p>Reconnect to load fixtures and forecasts.</p>
      <a href="">Try again</a></main></html>`, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}
