const path = require('node:path')
const router = require('express').Router()
const root = path.join(__dirname, '..', 'public')

// Updating a deployed stylesheet or script also updates the worker's cache namespace.
const fs = require('node:fs')
const hash = require('node:crypto').createHash('sha256')
for (const dir of ['assets/css', 'assets/js', 'static', 'assets/images/Logo']) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.isFile()) hash.update(entry.name).update(fs.readFileSync(path.join(root, dir, entry.name)))
  }
}
for (const file of ['manifest.json', 'service-worker.js', '../views/offline.ejs']) {
  hash.update(fs.readFileSync(path.join(root, file)))
}
const worker = 'self.assetRevision = "' + hash.digest('hex').slice(0, 16) + '"\n' +
  fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8')

router.get(['/manifest.json', '/static/manifest.json', '/static/manifest.webmanifest'], (req, res) =>
  res.type('application/manifest+json').sendFile('manifest.json', { root, maxAge: 0 }))

router.get('/service-worker.js', (req, res) =>
  res.set('Cache-Control', 'no-cache').type('application/javascript').send(worker))

router.get('/static/offline.html', (req, res) => res.render('offline'))

module.exports = router
