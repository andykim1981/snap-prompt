const APP_CACHE = 'snap-prompt-shell-v1';
const SHARE_CACHE = 'snap-prompt-share-v1';
const SHARE_META_URL = '/__shared__/meta.json';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(['/', '/manifest.webmanifest']))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== APP_CACHE && key !== SHARE_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function handleShareTarget(request) {
  try {
    const formData = await request.formData();
    const collected = [];

    for (const [, value] of formData.entries()) {
      if (value instanceof File && value.size > 0 && (!value.type || value.type.startsWith('image/'))) {
        collected.push(value);
      }
    }

    await caches.delete(SHARE_CACHE);

    if (collected.length > 0) {
      const cache = await caches.open(SHARE_CACHE);
      const items = [];

      for (let i = 0; i < collected.length; i += 1) {
        const file = collected[i];
        const key = `/__shared__/image-${i}`;
        const mimeType = file.type || 'image/jpeg';
        const buffer = await file.arrayBuffer();

        await cache.put(
          key,
          new Response(buffer, {
            headers: {
              'Content-Type': mimeType,
              'Cache-Control': 'no-store',
            },
          }),
        );

        items.push({
          key,
          name: file.name || `shared-${i + 1}.jpg`,
          type: mimeType,
        });
      }

      await cache.put(
        SHARE_META_URL,
        new Response(JSON.stringify({ timestamp: Date.now(), items }), {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }),
      );
    }

    return Response.redirect('/?shared=1', 303);
  } catch {
    return Response.redirect('/?shared=error', 303);
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(handleShareTarget(event.request));
    return;
  }

  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const cache = await caches.open(APP_CACHE);
        return (await cache.match('/')) || Response.error();
      }),
    );
  }
});
