/*
 * The phone app's service worker: lets it be installed to the home screen,
 * and opens the app's own files from the cache when the network is slow
 * or gone. Only the app's files: the hub and the API always go to the
 * network, and nothing from a chat is ever cached (it is encrypted, and
 * lives on the PC).
 */

const CACHE = "eesha-relay-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", event => {

    event.waitUntil((async () => {

        for (const name of await caches.keys())
            if (name !== CACHE)
                await caches.delete(name);

        await self.clients.claim();
    })());
});

self.addEventListener("fetch", event => {

    const url = new URL(event.request.url);

    if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/hub") || url.pathname.startsWith("/api") || url.pathname === "/healthz")
        return;

    // Newest first, the cache when the network fails.
    event.respondWith((async () => {

        const cache = await caches.open(CACHE);

        try {

            const answer = await fetch(event.request);

            if (answer.ok)
                await cache.put(event.request, answer.clone());

            return answer;

        } catch (error) {

            const kept = await cache.match(event.request) ?? (event.request.mode === "navigate" ? await cache.match("/") : undefined);

            if (kept)
                return kept;

            throw error;
        }
    })());
});
