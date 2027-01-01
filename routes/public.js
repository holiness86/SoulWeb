const siteSettings = require('../controllers/site-settings')
const TeamMember = require('../models/teamMember.model')
const app = require('express').Router()
const contactThrottle = require('../middlewares/security').throttle({ limit: 12, windowMs: 10 * 60 * 1000 })
const pages = require('../controllers/public')
const marketing=require('../controllers/marketing')
const {selectedService,selectedPackage}=require('../controllers/consultation')
const catalog = require('../controllers/catalog')
app.get(['/', '/about', '/services', '/portfolio', '/contact', '/blog', '/blog/:slug', '/privacy', '/terms', ...catalog.paths], (req,res,next) => {
  res.locals.privacyVersion = require('../controllers/public-consent').version
  const { PUBLIC_GA4_ID, PUBLIC_GSC_VERIFICATION } = process.env
  if (res.locals.cspNonce && /^G-[A-Z0-9]{6,20}$/.test(PUBLIC_GA4_ID || '')) res.locals.analyticsId = PUBLIC_GA4_ID
  if (/^[a-zA-Z0-9_-]{10,128}$/.test(PUBLIC_GSC_VERIFICATION || '')) res.locals.gscVerification = PUBLIC_GSC_VERIFICATION
  next()
}, catalog.navigation)
app.get(['/privacy','/terms'], async (req,res) => {
  const terms = req.path.replace(/\/$/, '').toLowerCase() === '/terms'
  res.render('policies', {terms, pagePath:terms ? '/terms' : '/privacy', siteSetting:await siteSettings()})
})
app.get(catalog.paths, catalog.detail)
app.get('/', pages.home)
app.get('/blog', pages.blog)
app.get('/blog/:slug', pages.blog)
app.post('/contact', contactThrottle, pages.contact)
app.get('/services', async (req, res) => {
    if(req.method==='GET')void marketing.view('services-index').catch(()=>{})
    const keys=(res.locals.services||[]).map(row=>row.category).filter(Boolean)
    const categoryRows=keys.length?await require('../models/category').find({type:'service',slug:{$in:keys}}).select('slug title').lean():[]
    const categoryOptions=[...new Set(keys)].map(slug=>({slug,title:categoryRows.find(row=>row.slug===slug)?.title||slug}))
    const category=typeof req.query.category==='string'&&categoryOptions.some(row=>row.slug===req.query.category)?req.query.category:''
    const serviceRows=category?res.locals.services.filter(row=>row.category===category):res.locals.services
    if(category){res.locals.pagePath='/services?category='+encodeURIComponent(category);res.locals.robotsDirective='noindex,follow'}
    res.render('services', { siteSetting: await siteSettings(),categoryOptions,category,serviceRows });
});

app.get('/portfolio', async (req,res) => {
    const [siteSetting,directory] = await Promise.all([siteSettings(),require('../controllers/portfolio-directory').listing(req.query)])
    if(req.method==='GET')void marketing.view('portfolio-index').catch(()=>{})
    res.render('portfolio',{siteSetting,...directory, ...(directory.q?{robotsDirective:'noindex,follow',pagePath:directory.directoryUrl(directory.category)}:{})})
})
app.get('/packages', (req, res) => res.redirect('/#packages'))

app.get('/about', async (req, res) => {
    const [siteSetting, members] = await Promise.all([
      siteSettings(),
      TeamMember.ordered({ published: true }).select('slug name image avatarIcon position bio skills contacts').lean()
    ])
    if(req.method==='GET')void marketing.view('about').catch(()=>{})
    res.render('about', { siteSetting, members, safeImage: TeamMember.safeImage, contactHref: TeamMember.contactHref })
});

app.get('/contact', async (req, res) => {
    const saved = req.flash('contact')
    const feedback = typeof saved==='string'?{message:saved,state:'success'}:saved||null
    const draft=feedback?.draft||{}
    if (feedback) res.set('Cache-Control', 'private, no-store')
    const service=selectedService(res.locals.services,draft.projectType||req.query.service)
    const [siteSetting,landingKey,plan]=await Promise.all([
      siteSettings(),marketing.validateLanding(draft.landingKey||req.query.landing),
      selectedPackage(draft.package||req.query.package,req.query.plan)
    ])
    res.render('contact', {feedback,draft,siteSetting,landingKey,selectedService:service,selectedPackage:plan})
});
module.exports = app
