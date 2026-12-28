const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createUploadStorage } = require('../upload-storage')

test('persistent uploads survive deployments; migration preserves existing files and deletions', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'soulweb-storage-'))
  t.after(() => fs.rm(temp, { recursive: true, force: true }))
  const root = path.join(temp, 'volume'), legacyRoot = path.join(temp, 'release/public/uploads')
  await fs.mkdir(path.join(legacyRoot, 'media'), { recursive: true })
  await fs.mkdir(path.join(root, 'media'), { recursive: true })
  await fs.writeFile(path.join(legacyRoot, 'media/image.png'), 'old image')
  await fs.writeFile(path.join(legacyRoot, 'media/movie.mp4'), 'video bytes')
  await fs.writeFile(path.join(legacyRoot, 'media/document.pdf'), 'document bytes')
  await fs.writeFile(path.join(root, 'media/image.png'), 'newer persistent image')
  const storage = createUploadStorage({ root, legacyRoot })
  await storage.initialize()
  assert.equal(await fs.readFile(path.join(root, 'media/image.png'), 'utf8'), 'newer persistent image')
  assert.equal(await fs.readFile(path.join(root, 'media/movie.mp4'), 'utf8'), 'video bytes')
  assert.equal(await fs.readFile(path.join(root, 'media/document.pdf'), 'utf8'), 'document bytes')
  await fs.unlink(path.join(root, 'media/document.pdf'))
  await storage.initialize()
  await assert.rejects(fs.access(path.join(root, 'media/document.pdf')), { code: 'ENOENT' })
  await fs.rm(path.join(temp, 'release'), { recursive: true, force: true })
  await createUploadStorage({ root, legacyRoot: path.join(temp, 'new-release/public/uploads') }).initialize()
  assert.equal(await fs.readFile(path.join(root, 'media/movie.mp4'), 'utf8'), 'video bytes')
  assert.throws(() => createUploadStorage({ root: 'relative/path' }), /absolute/)
})

test('real media uploader and public URLs use configured persistent directory', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'soulweb-media-volume-'))
  const oldRoot = process.env.UPLOAD_DIR
  process.env.UPLOAD_DIR = temp
  // Reload the configuration before loading the application and its uploaders.
  delete require.cache[require.resolve('../upload-storage')]
  const app = require('../server')
  const express = require('express')
  const { parseUpload } = require('../media-library')
  const harness = express()
  harness.post('/test-upload', parseUpload, (req, res) => res.json({ path: req.file.path, filename: req.file.filename }))
  harness.use(app)
  const server = harness.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    if (oldRoot === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = oldRoot
    await fs.rm(temp, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const body = new FormData()
  body.append('file', new Blob([await require('sharp')({ create: { width: 3, height: 2, channels: 3, background: 'blue' } }).png().toBuffer()], { type: 'image/png' }), 'image.png')
  const response = await fetch(origin + '/test-upload', { method: 'POST', body })
  assert.equal(response.status, 200)
  const uploaded = await response.json()
  assert.equal(uploaded.path, path.join(temp, 'media', uploaded.filename))
  const url = origin + '/uploads/media/' + uploaded.filename
  assert.match(uploaded.filename, /\.webp$/)
  const stored = await fetch(url)
  assert.equal(stored.headers.get('content-type'), 'image/webp')
  assert.equal((await require('sharp')(Buffer.from(await stored.arrayBuffer())).metadata()).format, 'webp')
  await fs.writeFile(path.join(temp, '.legacy-uploads-migrated-v1'), 'private migration marker')
  assert.equal((await fetch(origin + '/uploads/.legacy-uploads-migrated-v1')).status, 404)
  await fs.unlink(uploaded.path)
  assert.equal((await fetch(url)).status, 404)
})
