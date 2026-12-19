const cacheName = 'soulweb-static-v2'
const offline = '/static/offline.html'
const files = [offline, '/manifest.json', '/assets/js/pwa.js', '/assets/css/brand.css',
  ...['180', '192', '512', 'maskable-512'].map(size => '/static/icon-' + size + '.png')]

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith('soulweb-static-') && name !== cacheName)
    .map(name => caches.delete(name)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(offline, { cacheName })))
  } else if (files.includes(url.pathname) && !url.search) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName)
      try {
        const response = await fetch(request)
        if (response.ok && !response.redirected) await cache.put(request, response.clone()).catch(() => {})
        return response
      } catch {
        return await cache.match(request) || Response.error()
      }
    })())
  }
})
self.addEventListener('push', event => {
  let data
  try { data = event.data?.json() } catch {}
  event.waitUntil(self.registration.showNotification(data?.title || 'سُل وب', {
    body: data?.body || 'اعلان تازه‌ای دارید', lang: 'fa', dir: 'rtl',
    icon: '/static/icon-192.png',
    data: { url: ['/sw-admin/tickets', '/#portfolio'].includes(data?.url) ? data.url : '/' }
  }))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const target = new URL(event.notification.data?.url || '/', location.origin)
    if (target.origin !== location.origin) return
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => client.url === target.href)
    if (existing) return existing.focus()
    return self.clients.openWindow(target.href)
  })())
})
