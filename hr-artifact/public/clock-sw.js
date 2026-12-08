/* Phone Time Clock: lets /clock open with no signal (build 2026-12-08j).
 *
 * Jeffrey, 8 Dec 2026, for sites with no signal: "Yes, works offline".
 * Scope /clock only (the portal's own /sw.js never caches pages). The page
 * comes from the network when it answers within 5 seconds and is kept for
 * next time; with no signal the kept copy opens. Punches never pass through
 * here: the page keeps them on the phone and sends them when the signal is
 * back, and the name list is kept by the page itself.
 */
var CACHE = "ccd-clock-v1";
var PAGE = "/clock";
var ASSETS = ["/clock.webmanifest", "/favicon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll([PAGE].concat(ASSETS)); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k.indexOf("ccd-clock-") === 0 && k !== CACHE; })
          .map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

function network(req, ms) {
  return new Promise(function (resolve, reject) {
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; reject(new Error("slow")); } }, ms);
    fetch(req).then(function (res) {
      if (!done) { done = true; clearTimeout(timer); resolve(res); }
    }, function (err) {
      if (!done) { done = true; clearTimeout(timer); reject(err); }
    });
  });
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf("/.netlify/") === 0) return;

  if (req.mode === "navigate" && (url.pathname === "/clock" || url.pathname === "/clock.html")) {
    event.respondWith(
      network(req, 5000)
        .then(function (res) {
          if (res && res.ok && !res.redirected) {
            var copy = res.clone();
            caches.open(CACHE).then(function (cache) { cache.put(PAGE, copy); });
          }
          return res;
        })
        .catch(function () {
          return caches.match(PAGE).then(function (hit) { return hit || fetch(req); });
        })
    );
    return;
  }
  if (ASSETS.indexOf(url.pathname) >= 0) {
    event.respondWith(caches.match(url.pathname).then(function (hit) { return hit || fetch(req); }));
  }
});
