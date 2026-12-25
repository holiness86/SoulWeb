const siteSettings = require('../controllers/site-settings')
const TeamMember = require('../models/teamMember.model')
const app = require('express').Router()
const pages = require('../controllers/public')
const catalog = require('../controllers/catalog')
app.get(['/', '/about', '/services', '/contact', '/blog', '/blog/:slug', ...catalog.paths], catalog.navigation)
app.get(catalog.paths, catalog.detail)
app.get('/', pages.home)
app.get('/blog', pages.blog)
app.get('/blog/:slug', pages.blog)
app.post('/contact', pages.contact)
app.get('/services', async (req, res) => {
    res.render('services', { siteSetting: await siteSettings() });
});

app.get('/portfolio', (req, res) => res.redirect('/#portfolio'))
app.get('/packages', (req, res) => res.redirect('/#packages'))

app.get('/about', async (req, res) => {
    const [siteSetting, members] = await Promise.all([
      siteSettings(),
      TeamMember.ordered({ published: true }).select('slug name image avatarIcon position bio skills contacts').lean()
    ])
    res.render('about', { siteSetting, members, safeImage: TeamMember.safeImage, contactHref: TeamMember.contactHref })
});

app.get('/contact', async (req, res) => {
    const feedback = req.flash('contact')
    if (feedback) res.set('Cache-Control', 'private, no-store')
    res.render('contact', { feedback, siteSetting: await siteSettings() });
});
module.exports = app
