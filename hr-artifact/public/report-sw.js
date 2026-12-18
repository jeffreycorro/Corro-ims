/* Site report: lets /report open with no signal (build 2026-12-08l).
 *
 * The same rule as the time clock (public/clock-sw.js): scope /report only,
 * the page from the network when it answers within 5 seconds and kept for
 * next time; with no signal the kept copy opens. Reports never pass through
 * here: the page keeps them on the phone and sends them when the signal is
 * back, and the site and name lists are kept by the page itself.
 */
/* Bump with the HR build so a pinned phone drops the previous /report page
   (activate deletes every other ccd-report- cache). */
var CACHE = "ccd-report-2026-12-18c";
var PAGE = "/report";
var ASSETS = ["/report.webmanifest", "/favicon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png"];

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
        return Promise.all(keys.filter(function (k) { return k.indexOf("ccd-report-") === 0 && k !== CACHE; })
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

  if (req.mode === "navigate" && (url.pathname === "/report" || url.pathname === "/report.html")) {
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
