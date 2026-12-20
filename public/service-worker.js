const cacheName = 'soulweb-static-v4-' + (self.assetRevision || 'local')
const offline = '/static/offline.html'
const pages = ['/', '/services', '/about', '/contact', '/blog']
const core = [offline, '/manifest.json', '/assets/js/pwa.js', '/assets/css/brand.css',
  '/static/icon-180.png', '/static/icon-192.png', '/static/icon-512.png',
  '/static/icon-maskable-192.png', '/static/icon-maskable-512.png']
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
  const article = /^\/blog\/[^/]+$/.test(path)
  const isPublic = !url.search && (pages.includes(path) || article)
  const cache = await caches.open(cacheName).catch(() => null)
  try {
    const response = await fetch(request)
    if (cache && isPublic && [404, 410].includes(response.status)) await cache.delete(path)
    if (cache && isPublic && response.headers.get('Content-Type')?.includes('text/html')) {
      if (response.status >= 500) return await cache.match(path) || response
      await storeResponse(cache, path, response)
      if (article) await limit(cache, '/blog/', 24)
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

async function limit(cache, prefix, count) {
  const keys = (await cache.keys()).filter(key => new URL(key.url).pathname.startsWith(prefix))
  await Promise.all(keys.slice(0, Math.max(0, keys.length - count)).map(key => cache.delete(key)))
}

async function cacheFirst(request, key) {
  const cache = await caches.open(cacheName).catch(() => null)
  const saved = await cache?.match(key)
  if (saved) return saved
  const response = await fetch(request)
  if (cache && !response.headers.get('Content-Type')?.includes('text/html')) {
    await storeResponse(cache, key, response)
  }
  return response
}

// Uploaded covers can change independently of a deployment.
async function image(request, path) {
  const cache = await caches.open(cacheName).catch(() => null)
  try {
    const response = await fetch(request)
    if (cache) {
      if ([404, 410].includes(response.status)) await cache.delete(path)
      const size = Number(response.headers.get('Content-Length'))
      if (size > 0 && size <= 3145728 && response.headers.get('Content-Type')?.startsWith('image/')) {
        await storeResponse(cache, path, response)
        await limit(cache, '/uploads/', 32)
      }
    }
    return response
  } catch {
    return await cache?.match(path) || Response.error()
  }
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin ||
      request.headers.has('Range') || request.headers.has('Authorization')) return
  const path = url.pathname
  if (request.mode === 'navigate') {
    event.respondWith(navigate(request, url))
    return
  }
  if (core.includes(path) || /^\/(assets|static)\/.+\.(css|js|woff2?|ttf|svg|png|jpe?g|gif|webp|avif|ico)$/i.test(path)) {
    const key = path.endsWith('.woff2') ? path : url.href
    event.respondWith(cacheFirst(request, key))
    return
  }
  if (request.destination !== 'image' || url.search || !request.referrer ||
      !/^\/uploads\/(portfolio|banners|blog|media)\/[\w.-]+\.(png|jpe?g|gif|webp|avif)$/i.test(path)) return
  const source = new URL(request.referrer)
  if (source.origin === location.origin && (pages.includes(source.pathname) || source.pathname.startsWith('/blog/'))) {
    event.respondWith(image(request, path))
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
