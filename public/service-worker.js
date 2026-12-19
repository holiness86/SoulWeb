const cacheName = 'soulweb-static-v3'
const offline = '/static/offline.html'
const pages = ['/', '/services', '/about', '/contact']
const core = [offline, '/manifest.json', '/assets/js/pwa.js', '/assets/css/brand.css',
  '/static/icon-180.png', '/static/icon-192.png', '/static/icon-512.png']
const assets = [
  ...['home', 'style', 'bootstrap.rtl.min', 'page-banners'].map(name => '/assets/css/' + name + '.css'),
  ...['home', 'script', 'page-banners', 'bootstrap.bundle.min', 'jquery-3.7.1.min'].map(name => '/assets/js/' + name + '.js'),
  '/assets/css/Fonts/YekanBakh-VF.ttf',
  '/assets/css/icons-1.13.1/font/bootstrap-icons.min.css',
  '/assets/css/icons-1.13.1/font/fonts/bootstrap-icons.woff2',
  '/assets/images/Logo/Soulweb-Logo.webp', '/assets/images/Logo/SW-Soulweb-logo.webp',
  '/assets/images/Logo/favicon.png', '/assets/images/icons/soul-cursor.svg',
  '/assets/images/icons/soul-pointer.svg'
]

async function storeResponse(cache, key, response) {
  if (response.status !== 200 || response.redirected ||
      /private|no-store/i.test(response.headers.get('Cache-Control') || '')) return
  await cache.put(key, response.clone()).catch(() => {})
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    await cache.addAll(core)
    await Promise.allSettled([...pages, ...assets].map(async path => {
      const response = await fetch(path, { credentials: 'omit', cache: 'reload' })
      await storeResponse(cache, path, response)
    }))
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith('soulweb-static-') && name !== cacheName)
      .map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

async function navigate(request, url) {
  const path = url.pathname.replace(/\/$/, '') || '/'
  const isPublic = pages.includes(path) && !url.search
  const cache = await caches.open(cacheName).catch(() => null)
  try {
    const response = await fetch(request)
    if (cache && isPublic && response.headers.get('Content-Type')?.includes('text/html')) {
      if (response.status >= 500) return await cache.match(path) || response
      await storeResponse(cache, path, response)
    }
    return response
  } catch {
    if (cache && isPublic) {
      const saved = await cache.match(path)
      if (saved) return saved
    }
    return await cache?.match(offline) || Response.error()
  }
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin ||
      request.headers.has('Range') || request.headers.has('Authorization')) return
  if (request.mode === 'navigate') {
    event.respondWith(navigate(request, url))
    return
  }
  const path = url.pathname
  const publicImage = request.destination === 'image' &&
    /^\/uploads\/(portfolio|banners)\/[\w.-]+\.(png|jpe?g|gif|webp|avif)$/i.test(path) &&
    pages.includes(new URL(request.referrer || '/', location.origin).pathname)
  if (!core.includes(path) && !assets.includes(path) &&
      !publicImage && !/^\/static\/icon-(maskable-)?\d+\.png$/.test(path)) return
  if (url.search && !path.endsWith('.woff2')) return
  event.respondWith((async () => {
    const cache = await caches.open(cacheName).catch(() => null)
    try {
      const response = await fetch(request)
      if (cache && publicImage) {
        const size = Number(response.headers.get('Content-Length'))
        if (response.status === 404 || response.status === 410) await cache.delete(path)
        if (size > 0 && size <= 3145728 && response.headers.get('Content-Type')?.startsWith('image/')) {
          await storeResponse(cache, path, response)
          const images = (await cache.keys()).filter(key => new URL(key.url).pathname.startsWith('/uploads/'))
          await Promise.all(images.slice(0, Math.max(0, images.length - 32)).map(key => cache.delete(key)))
        }
      } else if (cache) await storeResponse(cache, path, response)
      return response
    } catch {
      return await cache?.match(path) || Response.error()
    }
  })())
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
