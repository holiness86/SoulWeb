const cacheName = 'soulweb-admin-v1'
const offline = '/sw-admin/offline'

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName)
  // Only the anonymous fallback is stored. All panel pages require a live session.
  await cache.add(new Request(offline, { credentials: 'omit', cache: 'reload' }))
  await self.skipWaiting()
})()))

self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys()
  await Promise.all(keys.filter(key => key.startsWith('soulweb-admin-') && key !== cacheName)
    .map(key => caches.delete(key)))
  await self.clients.claim()
})()))

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      !request.url.startsWith(self.registration.scope)) return
  event.respondWith(fetch(request).catch(async () =>
    (await caches.match(offline, { cacheName })) || Response.error()))
})

self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('تیکت جدید', {
    body: 'پیام تازه‌ای در پنل سُل وب دارید.', lang: 'fa', dir: 'rtl',
    icon: '/static/icon-192.png'
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const url = new URL('tickets', self.registration.scope).href
    const windows = await self.clients.matchAll({ type: 'window' })
    const existing = windows.find(client => client.url === url)
    return existing ? existing.focus() : self.clients.openWindow(url)
  })())
})
