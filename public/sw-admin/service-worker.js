const cacheName = 'soulweb-admin-v8'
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
  if(typeof value !== 'string') return '/sw-admin/'
  if(/^\/sw-admin\/(tickets|tasks|invoices|projects|blog|portfolio)(#[a-f0-9]{24})?$/.test(value) ||
     /^\/sw-admin\/(clients|prospects)(\/[a-f0-9]{24})?$/.test(value) ||
     /^\/sw-admin\/prospects\?follow=due$/.test(value) ||
     value === '/sw-admin/dailyreports' ||
     /^\/sw-admin\/reviews\/comments\?comment=([a-f0-9]{24})#comment-\1$/.test(value)) return value
  return '/sw-admin/'
}
function iconUrl(value) {
  return typeof value === 'string' && /^\/sw-admin\/notice-icons\/(projects|blog|portfolio|invoices|tasks|tickets|clients|prospects|reviews|dailyreports|default)\.png$/.test(value)
    ? value : '/sw-admin/icon-192.png?v=4'
}
function imageUrl(value) {
  return typeof value === 'string' && /^\/(?:uploads|assets)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp|gif|avif)$/i.test(value) && !value.includes('..') ? value : undefined
}
self.addEventListener('push', event => {
  let data
  try { data = event.data.json() || {} } catch { data = {} }
  const image = imageUrl(data.image)
  event.waitUntil(self.registration.showNotification(data.title || 'مدیریت سل وب', {
    body: data.body || 'اعلان جدید', lang: 'fa', dir: 'rtl', tag: data.tag, renotify:false,
    icon: iconUrl(data.icon), ...(image ? {image} : {}), data: { url: target(data.url) }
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
