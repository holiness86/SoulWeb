const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const sharp = require('sharp')

test('authenticated library, editor, team, catalog and cover uploads persist only final bytes', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'soulweb-uploads-'))
  process.env.UPLOAD_DIR = root
  process.env.NODE_ENV = 'test'
  const app = require('../server')
  await mongoose.connect('mongodb://127.0.0.1:27017/uploads_' + randomUUID().replaceAll('-', ''),
    { serverSelectionTimeoutMS: 5000 })
  t.after(async () => {
    try { await mongoose.connection.dropDatabase() } finally { await mongoose.disconnect(); await fs.rm(root, { force: true, recursive: true }) }
  })
  const password = randomUUID(), email = 'admin@example.test'
  const user = await mongoose.model('User').create({ name: 'Test Admin', email, password })
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const origin = 'http://127.0.0.1:' + server.address().port
  const login = await fetch(origin + '/sw-admin/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, password }) })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const jpeg = await sharp({ create: { width: 40, height: 8, channels: 3, background: 'orange' } }).jpeg().toBuffer()
  function send(route, fields = {}, data = jpeg) {
    const body = new FormData()
    for (const [k,v] of Object.entries(fields)) body.append(k,v)
    body.append(route.startsWith('api') ? 'file' : 'coverImage', new Blob([data], { type: 'image/jpeg' }), 'sample.jpg')
    return fetch(origin + '/sw-admin/' + route, { headers: { cookie }, method: 'POST', body, redirect: 'manual' })
  }
  for (const field of ['media','team','catalog','editor','blog','portfolio']) {
    const response = await send('api/media?field=' + field)
    assert.equal(response.status, 201)
    const item = await mongoose.model('Media').findById((await response.json())._id)
    assert.equal(item.originalName, 'sample.webp')
    assert.equal(item.mimeType, 'image/webp')
    assert.equal(item.url, '/uploads/media/' + item.filename)
    const data = await fs.readFile(path.join(root, 'media', item.filename))
    assert.equal(item.size, data.length)
    assert.equal((await sharp(data).metadata()).format, 'webp')
  }
  assert.equal((await send('api/media', {}, 'fake')).status, 400)
  assert.equal((await send('api/media', { title: 'a'.repeat(181) })).status, 400)
  assert.equal((await fs.readdir(path.join(root, 'media'))).length, 6)
  for (const [route, model] of [['blog','BlogPost'],['portfolio','Portfolio']]) {
    const fields = { title: 'First', content: '<p>text</p>', author: user.id }
    assert.equal((await send(route, fields)).status, 302)
    const first = await mongoose.model(model).findOne()
    assert.match(first.coverImage, /[.]webp$/)
    assert.equal((await send(route + '/' + first.id + '/update', fields)).status, 302)
    const updated = await mongoose.model(model).findById(first.id)
    assert.notEqual(updated.coverImage, first.coverImage)
    assert.ok(await mongoose.connection.db.collection('retiredImages').findOne({ _id: first.coverImage }))
    assert.ok((await send(route, {})).status >= 400)
    assert.equal((await fs.readdir(path.join(root, route))).length, 2)
  }
})
