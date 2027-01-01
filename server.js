const { randomBytes } = require('node:crypto')
require('dotenv').config({ quiet: true })
const express    = require('express')
const mongoose   = require('mongoose')
const path       = require('path')
const methodOverride = require('method-override');
const uploadStorage = require('./upload-storage')
const push = require('./push')
const Client    = require('./models/client.model')
const migrateTeamMembers = require('./migrations/team-members')
const mediaLibrary = require('./media-library')
const actions = require('./admin-actions')
const { requireAdminAuth } = require('./middlewares/auth')
const production = process.env.NODE_ENV === 'production'
const mongoUrl = require('./mongo-url')
const PORT = process.env.PORT || 3000
const { resolveSiteOrigin } = require('./controllers/marketing')
const localRun = !production && (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test' || process.env.npm_lifecycle_event === 'dev' || require.main !== module)
const siteOrigin = resolveSiteOrigin(process.env.SITE_URL, localRun ? 'http://localhost:' + PORT : 'https://soulweb.ir')
const app = express()
app.locals.resolveSiteOrigin = resolveSiteOrigin

// ─────────────────────────────────────────
//  MIDDLEWARE
// ─────────────────────────────────────────
app.locals.lightThemeColor = '#ffffff'
app.locals.themeColor = require('./public/sw-admin/manifest.json').theme_color
app.set('view engine', 'ejs')
app.set('views', path.join(__dirname, 'views'))
app.disable('x-powered-by')
if (production) app.set('trust proxy', 1)
app.use(require('./middlewares/security').securityHeaders)
// Keep Search Console verification independent of static asset packaging.
app.get(/^\/google74509b549b805625\.html$/, (req, res) => {
  res.status(200).set('Cache-Control', 'no-store').type('html').end('google-site-verification: google74509b549b805625.html')
})
app.get(/^\/googlef0f993271fda37f2\.html$/, (req, res) => {
  res.status(200).set('Cache-Control', 'no-store').type('html').end('google-site-verification: googlef0f993271fda37f2.html')
})

app.use((req, res, next) => {
  res.locals.cspNonce = randomBytes(18).toString('base64')
  res.set('Content-Security-Policy', `script-src 'self' 'nonce-${res.locals.cspNonce}' https://cdn.jsdelivr.net/npm/quill@1.3.7/dist/quill.js`)
  res.locals.pagePath = req.path
  const publicHost = [req.hostname, req.get('x-forwarded-host')]
    .some(host => ['soulweb.ir', 'www.soulweb.ir'].includes(String(host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')))
  res.locals.origin = publicHost ? resolveSiteOrigin(process.env.SITE_URL, 'https://soulweb.ir') : siteOrigin
  next()
})
app.use(['/sw-admin', '/api', '/clients'], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  res.set('X-Robots-Tag', 'noindex, nofollow')
  next()
})
app.use(require('./routes/pwa'))
app.use('/uploads', express.static(uploadStorage.root, {
  dotfiles: 'deny',
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'")
  }
}))
// Missing uploads must not fall through to an obsolete copy in the deployment.
app.use('/uploads', (req, res) => res.status(404).render('404', { pagePath: req.originalUrl.split('?')[0] }))
app.use('/assets', require('./middlewares/asset-encoding')(path.join(__dirname,'public/assets')))
app.use('/assets/css/icons-1.13.1', express.static(path.join(__dirname, 'public/assets/css/icons-1.13.1'), {
  maxAge: '1y', immutable: true
}))
app.use('/assets', express.static(path.join(__dirname,'public/assets'), {maxAge:'1h', etag:true}))
app.use(express.static(path.join(__dirname, 'public')))
app.use(express.urlencoded({ extended: true }))
app.use(express.json())
app.use(methodOverride('_method'))
const createSession = require('./middlewares/session')
const sessions = express.Router()
if (require.main !== module) sessions.use(createSession({ production }))
app.use(sessions)
app.use(require('./middlewares/flash'))
app.use(require('./routes/marketing'))
app.use(require('./routes/public'))
app.use(require('./routes/content-comments'))
push.install(app)
app.locals.richText = require('./controllers/rich-text')
app.locals.mediaProfiles = mediaLibrary.profiles
app.use('/sw-admin', actions.notices)
app.post('/sw-admin/actions/:token/undo', requireAdminAuth, actions.undo)

app.use(require('./routes/team-automation'))
app.use(require('./routes/dashboard'))
app.use(require('./routes/projects'))
app.use(require('./routes/client-portal'))
app.use(require('./routes/clients'))
app.use(require('./routes/prospects'))
app.use(require('./routes/tickets'))
app.use(require('./routes/invoices'))
app.use(require('./routes/finance'))
app.use(require('./routes/subscriptions'))
app.use(require('./routes/content'))
app.use(require('./routes/packages'))
app.use(require('./routes/services'))
app.use(require('./routes/tasks'))
app.use(require('./routes/dailyreports'))
app.use(require('./routes/edit'))
app.use(require('./routes/team'))
app.use(require('./routes/settings'))
app.use(require('./routes/categories'))
app.use(require('./routes/auth'))
app.use(require('./routes/media'))
app.use((req, res, next) => {
  if (res.locals.services || req.method !== 'GET' || !req.accepts('html') || req.path.startsWith('/sw-admin') || path.extname(req.path)) return next()
  return require('./controllers/catalog').navigation(req, res, next)
})
app.use((req, res) => res.status(404).render('404'))
app.use(require('./middlewares/error'))
module.exports = app

async function initialize() {
  const uri = mongoUrl()
  if (production && !process.env.SESSION_SECRET) throw new Error('Production requires SESSION_SECRET')
  await uploadStorage.initialize()
  await mongoose.connect(uri)
  sessions.use(createSession({ production, client: mongoose.connection.getClient() }))
}

if (require.main === module) initialize()
  .then(migrateTeamMembers)
  .then(require('./migrations/public-pages'))
  .then(require('./migrations/category-colors'))
  .then(async () => {
    await Client.createIndexes()
    const indexes = await Client.collection.indexes()
    if (indexes.some(index => index.name === 'email_1' && index.unique && index.key.email === 1 && Object.keys(index.key).length === 1)) {
      try {
        await Client.collection.dropIndex('email_1')
      } catch (err) {
        if (err.codeName !== 'IndexNotFound') throw err
      }
    }
  })
  .then(() => require('./models/task.model').createIndexes())
  .then(() => require('./models/dailyReport.model').createIndexes())
  .then(() => require('./models/landingMetric.model').createIndexes())
  .then(mediaLibrary.indexLegacyCovers)
  .then(() => {
    console.log('DB is connected ✅')
    require('./image-references').start()
    push.start()
    require('./controllers/recurring-tasks').start()
    require('./controllers/team-automation').start()
    const listener = app.listen(PORT, () => {
      console.log(`Server running on port ${listener.address().port}`)
    })
  })
  .catch(err => {
    console.error('Server initialization failed ❌', err.message)
    process.exit(1)
  })
