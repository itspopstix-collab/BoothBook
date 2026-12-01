// Service Worker (No-Cache Mode)
// ล้าง Cache เก่าทั้งหมดและไม่แคชข้อมูล/หน้าเว็บ เพื่อป้องกันข้อมูลเก่าค้างบน iPadOS / Web PWA

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', () => {
  // ปล่อยผ่านไปยัง network ตรงๆ ไม่เก็บลง Cache API
});
