const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')

test('production entry point, public pages, admin navigation and writes', { timeout: 90000 }, async t => {
  const name = 'soulweb_http_' + randomUUID().replaceAll('-', '')
  const uri = 'mongodb://127.0.0.1:27017/' + name
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 })
  const password = randomUUID(), email = 'admin@example.test'
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: '0', NODE_ENV: 'test', MONGO_URL: uri, SESSION_SECRET: randomUUID() },
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit']
  })
  t.after(async () => {
    if (server.exitCode === null) {
      const closed = once(server, 'exit')
      server.kill()
      await closed
    }
    try { await mongoose.connection.dropDatabase() } finally { await mongoose.disconnect() }
  })
  const origin = await new Promise((resolve, reject) => {
    server.once('exit', code => reject(new Error('Startup failed ' + code)))
    server.stdout.on('data', data => {
      const match = /Server running on port (\d+)/.exec(data)
      if (match) resolve('http://127.0.0.1:' + match[1])
    })
  })
  const User = require('../models/user.model')
  const Client = require('../models/client.model')
  const Blog = require('../models/blogPost.model')
  const Ticket = require('../models/Ticket.model')
  await User.create({ email, password, name: 'Test Admin' })
  await Blog.create({ title: 'Article', slug: 'article', author: 'Writer', status: 'published', body: '<p>Hello</p><script>bad()</script>' })
  let cookie = ''
  const request = async (path, fields, status = 200, headers = {}) => {
    const response = await fetch(origin + path, { redirect: 'manual', headers: { cookie, ...headers },
      method: fields ? 'POST' : 'GET', body: fields && new URLSearchParams(fields) })
    assert.equal(response.status, status, path + ' returned ' + response.status)
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return response
  }
  const links = new Set()
  const checkPage = async (path, code = 200) => {
    const response = await request(path, null, code)
    if (path.startsWith('/sw-admin')) assert.match(response.headers.get('cache-control'), /no-store/)
    const html = await response.text()
    const panel = path.startsWith('/sw-admin/')
    if (panel) assert.match(html, /data-install/, path)
    else assert.doesNotMatch(html, /data-install|rel="manifest"|sw-admin\/pwa\.js/, path)
    const panelTags = panel ? ['name="theme-color"', 'name="apple-mobile-web-app-capable"', 'rel="apple-touch-icon"', 'rel="manifest"', '/sw-admin/pwa.js'] : []
    for (const tag of ['<title>', 'name="description"', 'name="viewport"', ...panelTags, 'rel="canonical"', 'property="og:title"', 'property="og:url"']) {
      assert.equal(html.split('</head>')[0].split(tag).length, 2, path + ' ' + tag)
    }
    for (const [,url] of html.matchAll(/(?:href|src)="(\/[^"#]*)"/g)) if (!url.startsWith('//')) links.add(url)
    return html
  }
  for (const path of ['/', '/services', '/about', '/contact', '/blog', '/sw-admin/login']) await checkPage(path)
  assert.doesNotMatch(await checkPage('/blog/article'), /bad\(\)/)
  await checkPage('/blog/missing', 404)
  await checkPage('/missing', 404)
  const malformed = await fetch(origin + '/contact', {method:'POST', headers:{'content-type':'application/json'}, body:'{'})
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).success, false)
  await request('/contact', {}, 400)
  const contact = { name:'Someone', email, phone:'09123456789', message:'Consultation' }
  await request('/contact', contact, 303, { accept: 'text/html' })
  assert.match(await checkPage('/contact'), /پیام دریافت شد/)
  assert.doesNotMatch(await checkPage('/contact'), /پیام دریافت شد/)
  assert.equal(await Ticket.countDocuments(), 1)
  assert.equal((await request('/sw-admin/', null, 302)).headers.get('location'), '/sw-admin/login')
  await request('/sw-admin/login', { email, password:'wrong' }, 401)
  await request('/sw-admin/login', { email, password }, 302)
  assert.ok(await mongoose.connection.db.collection('sessions').countDocuments())
  for (const page of ['/', '/prospects', '/prospects/new', '/projects','/tasks','/clients','/tickets','/invoices','/reports','/portfolio','/portfolio/form','/packages','/reviews','/media','/team','/team/new','/settings','/settings/categories','/blog','/blog-form']) {
    await checkPage('/sw-admin' + page)
  }
  for (const path of links) {
    const response = await fetch(origin + path.replaceAll('&amp;', '&'), { headers: {cookie} })
    await response.body?.cancel()
    assert.ok(response.ok, path + ' returned ' + response.status)
  }
  const packages = '/sw-admin/packages'
  const Package = require('../models/package.model')
  await request(packages + '/save', {name:'Test',price:'-5'}, 400)
  for (const name of ['First plan','Second plan']) {
    await request(packages + '/save', { name, price:'10', sales:'3', views:'5', slug:'' }, 302)
  }
  assert.equal(await Package.countDocuments({ sales:3, views:5 }), 2)
  assert.match(await checkPage('/'), /Second plan/)
  await checkPage(packages)
  const clients = '/sw-admin/clients'
  await request(clients, {name:' '}, 302)
  assert.equal(await Client.countDocuments(), 0)
  await request(clients, {name:'First'}, 302)
  const client = await Client.findOne({name:'First'})
  await request(clients + '/' + client.id + '/update', {name:'Second'}, 302)
  assert.equal((await Client.findById(client.id)).name,'Second')
  const categories = '/sw-admin/settings/categories'
  const Category = require('../models/category')
  await request(categories, { type: 'service', title: 'Web' }, 303)
  const category = await Category.findOne()
  await request(categories + '/' + category.id + '/update', {title:'Webshop'}, 303)
  assert.match(await checkPage(categories), /Webshop/)
  await request(categories + '/' + category.id + '/delete', {}, 303)
  assert.equal(await Category.countDocuments(), 0)
  const taskBase = '/sw-admin/tasks'
  await request(taskBase, {title:'Example'}, 302)
  const task = await require('../models/task.model').findOne()
  await checkPage(taskBase + '/' + task.id + '/edit')
  await request(taskBase + '/' + task.id + '/update', { title:'Changed', priority:'high' }, 303)
  await request(taskBase + '/' + task.id + '/delete', {}, 302)
  const ticketPath = '/sw-admin/tickets/' + (await Ticket.findOne()).id
  await checkPage(ticketPath + '/edit')
  await request(ticketPath + '/update', { subject:'New subject' }, 303)
  const Invoice = require('../models/invoice.model')
  await request('/sw-admin/invoices/add', {client:client.id, item_desc:'Hosting', item_qty:'۲', item_price:'۵۰', status:'draft'}, 302)
  const invoice = await Invoice.findOne()
  assert.equal(invoice.total, 100)
  const invoicePath = '/sw-admin/invoices/' + invoice.id
  await checkPage(invoicePath + '/edit')
  await request(invoicePath + '/update', {notes:'ok', 'items[0][description]':'Hosting', 'items[0][quantity]':'3', 'items[0][unitPrice]':'50'}, 303)
  assert.equal((await Invoice.findById(invoice.id)).total, 150)
  await request(invoicePath + '/delete', {}, 302)
  await request(clients + '/' + client.id + '/delete', {}, 302)
  assert.equal(await Client.countDocuments(), 0)
  await request('/sw-admin/logout', {}, 302)
  await request(clients, null, 302)
})
