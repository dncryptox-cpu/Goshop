// Thay Fam: trang lấy bản MỚI từ mạng trước (tối đa 3 giây), mạng chậm/mất mới dùng bản đã lưu.
// Dữ liệu (Apps Script / Supabase) KHÔNG cache ở đây — trang tự lưu bản chụp dữ liệu trong localStorage.
const C = 'thayfam-v2';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(['/thayfam/', 'https://cdn.jsdelivr.net/npm/alpinejs@3.14.1/dist/cdn.min.js']).catch(() => {}))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  const page = r.mode === 'navigate' && (u.pathname === '/thayfam/' || u.pathname === '/thayfam/index.html');
  const asset = /cdn\.jsdelivr\.net\/npm\/alpinejs|\/thayfam\/(icon|img\/)|\/appnav\.js/.test(r.url);
  if (!page && !asset) return;
  if (asset) {   // ảnh, alpine: dùng bản lưu, cập nhật nền
    e.respondWith(caches.open(C).then(async (c) => {
      const old = await c.match(r);
      const fresh = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => old);
      return old || fresh;
    }));
    return;
  }
  // trang: mạng trước, luôn bỏ qua cache HTTP của trình duyệt
  e.respondWith(caches.open(C).then(async (c) => {
    const fresh = fetch(r.url, { cache: 'no-store' }).then((res) => { if (res.ok) c.put('/thayfam/', res.clone()); return res; });
    const late = new Promise((ok) => setTimeout(ok, 3000)).then(() => c.match('/thayfam/'));
    try {
      const res = await Promise.race([fresh, late.then((o) => o || fresh)]);
      if (res) {
        // mạng chậm → đã trả bản lưu; bản mới về thì báo trang
        fresh.then(async (n) => { if (n !== res && n.ok) (await self.clients.matchAll()).forEach((cl) => cl.postMessage('tf-update')); }).catch(() => {});
        return res;
      }
    } catch (_) { /* mất mạng */ }
    return (await c.match('/thayfam/')) || fetch(r);
  }));
});
