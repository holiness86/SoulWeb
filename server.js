require('dotenv').config({ quiet: true })
const express    = require('express')
const mongoose   = require('mongoose')
const path       = require('path')
const session    = require('express-session');
const methodOverride = require('method-override');
const uploadStorage = require('./upload-storage')
const push = require('./push')
const Client    = require('./models/client.model')
const Ticket    = require('./models/Ticket.model')
const migrateTeamMembers = require('./migrations/team-members')
const mediaLibrary = require('./media-library')
const actions = require('./admin-actions')
const { MongoStore } = require('connect-mongo')
const { requireAdminAuth } = require('./middlewares/auth')
const { randomBytes } = require('node:crypto')
const production = process.env.NODE_ENV === 'production'
if (production && (!process.env.SESSION_SECRET || !process.env.MONGO_URL)) {
  throw new Error('Production requires SESSION_SECRET and MONGO_URL')
}
const DB_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/SoulWeb'
const PORT = process.env.PORT || 3000
const app = express()

// ─────────────────────────────────────────
//  MIDDLEWARE
// ─────────────────────────────────────────
app.set('view engine', 'ejs')
app.set('views', path.join(__dirname, 'views'))
app.use('/uploads', express.static(uploadStorage.root, { dotfiles: 'deny' }))
// Missing uploads must not fall through to an obsolete copy in the deployment.
app.use('/uploads', (req, res) => res.status(404).render('404', { pagePath: req.originalUrl.split('?')[0] }))
app.get(['/manifest.json', '/static/manifest.json', '/static/manifest.webmanifest'], (req, res) =>
  res.type('application/manifest+json').sendFile(path.join(__dirname, 'manifest.json')))
app.use(express.static(path.join(__dirname, 'public')))
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.locals.pagePath = req.path
  res.locals.origin = process.env.SITE_URL || 'http://localhost:' + PORT
  if (req.get('sec-fetch-site') === 'cross-site' && !['GET','HEAD'].includes(req.method)) return res.sendStatus(403)
  next()
})
app.use(express.urlencoded({ extended: true }))
app.use(express.json())
app.use(methodOverride('_method'))
if(process.env.NODE_ENV==='production'){
  app.set('trust proxy',1)
}
app.use(session({
  secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
  store: require.main === module ? MongoStore.create({ mongoUrl: DB_URL }) : undefined,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV==='production',
    httpOnly: true,
    sameSite:'lax',
    maxAge: 1000 * 60 * 60 * 24 // 1 day
  }
}));

app.use(require('./middlewares/flash'))
app.use(require('./routes/public'))
push.install(app)
app.locals.richText = require('./controllers/rich-text')
app.locals.mediaProfiles = mediaLibrary.profiles
app.use('/sw-admin', actions.notices)
app.post('/sw-admin/actions/:token/undo', requireAdminAuth, actions.undo)


// ─────────────────────────────────────────
// ADMIN LOCALS — اطلاعات مشترک هدر و سایدبار
// ─────────────────────────────────────────

app.use('/sw-admin', async (req, res, next) => {
    const admin = req.session?.user;

    if (!admin) return next();

    try {
        const name = String(admin.name || 'مدیر').trim();
        const words = name.split(/\s+/).filter(Boolean);

        res.locals.adminUser = {
            name: name,
            role: admin.role || 'مدیر',
            initials: words.slice(0, 2).map(w => w[0]).join('')
        };

        const openTickets = await Ticket.countDocuments({
            status: 'open'
        });

        res.locals.ticketBadge = openTickets;
        res.locals.notifCount = openTickets;

    } catch (err) {
        console.error('Admin locals error:', err);

        res.locals.ticketBadge = 0;
        res.locals.notifCount = 0;
    }

    next();
});


app.use(require('./routes/dashboard'))
app.use(require('./routes/projects'))
app.use(require('./routes/clients'))
app.use(require('./routes/tickets'))
app.use(require('./routes/invoices'))
app.use(require('./routes/content'))
app.use(require('./routes/packages'))
app.use(require('./routes/tasks'))
app.use(require('./routes/edit'))
app.use(require('./routes/team'))
app.use(require('./routes/settings'))
app.use(require('./routes/categories'))
app.use(require('./routes/auth'))
app.use(require('./routes/media'))
app.use((req, res) => res.status(404).render('404'))
app.use(require('./middlewares/error'))
module.exports = app

if (require.main === module) uploadStorage.initialize()
  .then(() => mongoose.connect(DB_URL))
  .then(migrateTeamMembers)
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
  .then(mediaLibrary.indexLegacyCovers)
  .then(() => {
    console.log('DB is connected ✅')
    const listener = app.listen(PORT, () => {
      console.log(`Server running on port ${listener.address().port}`)
    })
  })
  .catch(err => {
    console.error('Server initialization failed ❌', err.message)
    process.exit(1)
  })
