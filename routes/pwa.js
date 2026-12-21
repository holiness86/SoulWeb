const router = require('express').Router()

router.get(/^\/sw-admin$/i, (req, res) =>
  res.redirect(308, '/sw-admin/' + req.originalUrl.slice(req.path.length)))

router.get('/sw-admin/manifest.json', (req, res) =>
  res.type('application/manifest+json').send(require('../public/sw-admin/manifest.json')))

router.get('/sw-admin/service-worker.js', (req, res, next) => {
  res.set('Service-Worker-Allowed', '/sw-admin/')
  next()
})

router.get('/sw-admin/offline', (req, res) => res.render('offline', { embeddedFont: require('../controllers/embedded-font') }))

// Existing installations check this URL for worker updates.
router.get('/service-worker.js', (req, res) =>
  res.set('Cache-Control', 'no-store').sendFile(require.resolve('../public/service-worker.js')))

module.exports = router
