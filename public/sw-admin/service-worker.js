const cacheName = 'soulweb-admin-v7'
const offline = '/sw-admin/offline'

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName)
  // Only the anonymous fallback and app icon are stored. All panel pages require a live session.
  await cache.addAll([offline, '/sw-admin/icon-192.png?v=4'].map(url => new Request(url, { credentials: 'omit', cache: 'reload' })))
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
  if (request.url === self.registration.scope + 'icon-192.png?v=4' && request.method === 'GET') {
    event.respondWith(caches.match(request, { cacheName }).then(response => response || fetch(request)))
    return
  }
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      !request.url.startsWith(self.registration.scope)) return
  event.respondWith(fetch(request).catch(async () =>
    (await caches.match(offline, { cacheName })) || Response.error()))
})

function target(value) {
  return /^\/sw-admin\/(tickets|tasks|invoices|projects|blog|portfolio)#[a-f0-9]{24}$/.test(value) ? value : '/sw-admin/'
}
self.addEventListener('push', event => {
  let data
  try { data = event.data.json() } catch { data = {} }
  event.waitUntil(self.registration.showNotification(data.title || 'مدیریت سُل وب', {
    body: data.body || 'اعلان جدید', lang: 'fa', dir: 'rtl', tag: data.tag,
    icon: '/sw-admin/icon-192.png?v=4', data: { url: target(data.url) }
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const url = new URL(target(event.notification.data?.url), self.registration.scope).href
    const windows = await self.clients.matchAll({ type: 'window' })
    const existing = windows.find(client => client.url === url)
    return existing ? existing.focus() : self.clients.openWindow(url)
  })())
})
