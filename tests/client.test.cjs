const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const app = require('../server')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')

test('public layouts, keyboard navigation, theme and contact validation', {
  timeout: 120000, skip: !process.env.CHROME_PATH
}, async t => {
  const dbName = 'soulweb_ui_' + randomUUID().replaceAll('-', '')
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 5000 })
  t.after(async () => {
    try { await mongoose.connection.dropDatabase() } finally { await mongoose.disconnect() }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server,'listening')
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await (await import('puppeteer-core')).launch({
    executablePath: process.env.CHROME_PATH, headless: true, pipe: true
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setBypassServiceWorker(true)
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}, {name:'prefers-color-scheme',value:'light'}])
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', r => { if (r.status() >= 400 && !r.url().endsWith('/missing')) errors.push(r.url()) })
  for (const [i, path] of ['/', '/services','/about','/blog','/missing','/contact?service=store#consult'].entries()) {
    await page.goto(origin + path)
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.$$eval('h1', nodes => nodes.length),1)
    if (i === 0 && process.env.CLIENT_SCREENSHOTS) {
      for (const [label, width, height, scale] of [['desktop',1440,900,1],['mobile',390,844,2]]) {
        await page.setViewport({width, height, deviceScaleFactor:scale})
        await page.screenshot({path:'.local/home-' + label + '.png'})
      }
    }
    for (const width of [1440,1024,768,375,320]) {
      await page.setViewport({ width, height:860, deviceScaleFactor: width > 1000 ? 0.65 : 1 })
      const issues = await page.evaluate(() => {
        const bad = []
        if (document.documentElement.scrollWidth > innerWidth) {
          bad.push(['overflow', document.documentElement.scrollWidth, ...Array.from(document.querySelectorAll('body *')).filter(n => n.getBoundingClientRect().left < -1).slice(0,5).map(n=>n.tagName+'.'+n.className)])
        }
        for (const node of document.querySelectorAll('header a,header button,summary')) {
          const box = node.getBoundingClientRect()
          if (box.width && (box.left < -1 || box.right > innerWidth+1)) bad.push(node.outerHTML.slice(0,90))
        }
        if ([...document.images].some(img => !img.hasAttribute('alt'))) bad.push('alt')
        return bad
      })
      if (issues.length) errors.push({path,width,issues})
      if (process.env.CLIENT_SCREENSHOTS && [1440,375].includes(width)) {
        await page.screenshot({path:'.local/client-' + i + '-' + width + '.png'})
      }
    }
  }
  await page.focus('summary')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.mobile-menu[open]')
  assert.ok(await page.evaluate(() => Array.from(document.querySelectorAll('.mobile-menu a')).every(a => {
    const rect = a.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44
  })))
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY')
  const before = await page.$eval('#themeToggle', n => n.getAttribute('aria-pressed'))
  await page.click('#themeToggle')
  assert.notEqual(await page.$eval('#themeToggle', n => n.getAttribute('aria-pressed')), before)
  assert.equal(await page.$eval('#projectType', n=>n.value), 'ecommerce')
  await page.click('button[type=submit]')
  assert.equal(await page.$$eval('.is-invalid', nodes=>nodes.length),4)
  for (const [key,value] of Object.entries({name:'کاربر آزمایشی',phone:'۰۹۱۲۳۴۵۶۷۸۹',email:'client@example.test',message:'فروشگاه اینترنتی'})) {
    await page.type('#client-'+key, value)
  }
  assert.deepEqual(await page.$$eval('.is-invalid', nodes=>nodes.map(n=>n.name)), [])
  await page.click('button[type=submit]')
  await page.waitForSelector('.form-notice[data-state=success]', {timeout:8000})
  assert.equal(await mongoose.model('Ticket').countDocuments(),1)
  assert.deepEqual(errors,[])
})
