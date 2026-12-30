// Cache app để mở được khi mất mạng (phòng gym sóng yếu).
// Mỗi lần sửa index.html, tăng VERSION để điện thoại tải bản mới.
const VERSION = 'siet-dang-v35';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'fonts/archivo-condensed.woff2',
  'figures/run.webp',
  'figures/run-still.webp',
  'figures/sit.webp',
  ...['hip-thrust', 'dumbbell-romanian-deadlift', 'lat-pulldown', 'seated-cable-row', 'plank', 'leg-press', 'step-up', 'lying-leg-curl', 'back-extension', 'cable-kickback', 'hip-abduction-machine', 'dead-bug', 'goblet-box-squat', 'cable-pull-through', 'one-arm-dumbbell-row', 'dumbbell-lateral-raise', 'lying-leg-raise', 'close-grip-pulldown', 'reverse-lunge', 'side-plank', 'bicycle-crunch', 'dumbbell-shoulder-press', 'dumbbell-bench-press', 'incline-push-up', 'push-up', 'triceps-pushdown'].map((n) => `exercises/${n}-thumb.webp`)
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Thông báo đẩy: máy chủ gửi {title, body, url, tag} đã mã hoá; iPhone bắt buộc hiện thông báo cho mỗi lần đẩy.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Siết dáng', {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    data: { url: d.url || './' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  const tab = url.split('#')[1] || '';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      for (const c of cs) {
        if (c.url.startsWith(self.registration.scope)) {
          c.postMessage({ tab });
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Trang chính: ưu tiên mạng để luôn có bản mới, mất mạng thì dùng bản đã lưu.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('index.html', copy));
          return res;
        })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  // File tĩnh: dùng bản đã lưu, đồng thời cập nhật ngầm.
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(VERSION).then((c) =>
        c.match(req).then((hit) => {
          const net = fetch(req)
            .then((res) => {
              if (res.ok) c.put(req, res.clone());
              return res;
            })
            .catch(() => hit);
          return hit || net;
        })
      )
    );
  }
});
