const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const express = require('express')
const mongoose = require('mongoose')
const app = require('../server')

async function serve(t, handler) {
  const server = handler.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return 'http://127.0.0.1:' + server.address().port
}

test('install manifest, icons, legacy URLs, offline page and worker headers', async t => {
  const origin = await serve(t, app)
  const manifest = require('../public/manifest.json')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  for (const url of ['/manifest.json', '/static/manifest.json', '/static/manifest.webmanifest']) {
    const response = await fetch(origin + url)
    assert.match(response.headers.get('content-type'), /application\/manifest\+json/)
    assert.deepEqual(await response.json(), manifest)
  }
  for (const purpose of ['any', 'maskable']) {
    for (const sizes of ['192x192', '512x512']) {
      assert.ok(manifest.icons.some(icon => icon.sizes === sizes && icon.purpose === purpose))
    }
  }
  for (const item of [...manifest.icons, ...manifest.screenshots]) {
    const response = await fetch(origin + item.src)
    assert.equal(response.status, 200, item.src)
    const png = Buffer.from(await response.arrayBuffer())
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), item.sizes)
  }
  const worker = await fetch(origin + '/service-worker.js')
  assert.match(worker.headers.get('cache-control'), /no-cache/)
  assert.match(worker.headers.get('content-type'), /javascript/)
  assert.match(await worker.text(), /self.assetRevision = "[a-f0-9]+"/)
  assert.match(await (await fetch(origin + '/static/offline.html')).text(), /اتصال برقرار نشد/)
})

test('Chrome installation controls, cache policies and offline navigation', {
  timeout: 90000, skip: !process.env.CHROME_PATH
}, async t => {
  const dbName = 'soulweb_pwa_' + randomUUID().replaceAll('-', '')
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 5000 })
  t.after(async () => {
    try { await mongoose.connection.dropDatabase() } finally { await mongoose.disconnect() }
  })
  let offline = false
  let cssRequests = 0
  const site = express()
  site.use((req, res, next) => {
    if (offline) return req.socket.destroy()
    if (req.path === '/assets/css/brand.css') cssRequests++
    next()
  })
  site.use(app)
  const origin = await serve(t, site)
  const browser = await (await import('puppeteer-core')).launch({
    executablePath: process.env.CHROME_PATH, headless: true, pipe: true
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  await page.setViewport({ width: 1440, height: 900 })
  await page.goto(origin)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const cdp = await page.createCDPSession()
  const manifest = await cdp.send('Page.getAppManifest')
  assert.deepEqual(manifest.errors, [])
  assert.equal(JSON.parse(manifest.data).display, 'standalone')
  const problems = await cdp.send('Page.getInstallabilityErrors')
  assert.deepEqual(problems.installabilityErrors, [])
  await page.waitForSelector('header [data-install]', { visible: true })
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = async () => { window.promptCalled = true }
    event.userChoice = Promise.resolve({ outcome: 'accepted' })
    window.dispatchEvent(event)
  })
  await page.click('header [data-install]')
  await page.waitForFunction(() => window.promptCalled && Array.from(document.querySelectorAll('[data-install]')).every(b => b.hidden))
  const previous = cssRequests
  assert.ok(await page.evaluate(async () => (await fetch('/assets/css/brand.css', { cache:'reload' })).ok))
  assert.equal(cssRequests, previous)
  const Blog = mongoose.model('BlogPost')
  const article = await Blog.create({ title: 'Network update', slug:'news', author:'Team', body:'Body', status:'published' })
  await page.setViewport({ width: 375, height: 812, isMobile:true, hasTouch:true })
  await page.goto(origin + '/blog')
  assert.match(await page.content(), /Network update/)
  await page.waitForSelector('header [data-install]', { visible: true })
  assert.ok(await page.evaluate(() => document.querySelector('header [data-install]').getBoundingClientRect().right <= innerWidth))
  await page.goto(origin + '/blog/' + article.slug)
  await page.goto(origin + '/sw-admin/login')
  assert.equal(await page.evaluate(async () => !!await caches.match('/sw-admin/login')), false)
  offline = true
  for (const url of ['/', '/services', '/about', '/contact', '/blog', '/blog/news']) {
    const result = await page.goto(origin + url)
    assert.ok(result.fromServiceWorker(), url)
    assert.doesNotMatch(await page.title(), /بدون اتصال/)
  }
  await page.goto(origin + '/sw-admin')
  assert.match(await page.title(), /بدون اتصال/)
  assert.deepEqual(errors, [])
})
