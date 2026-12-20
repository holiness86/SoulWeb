const Setting   = require('../models/setting.model')
const TeamMember = require('../models/teamMember.model')
const app = require('express').Router()
const pages = require('../controllers/public')
app.get('/', pages.home)
app.get('/blog', pages.blog)
app.get('/blog/:slug', pages.blog)
app.post('/contact', pages.contact)
app.get('/services', async (req, res) => {
    res.render('services', { siteSetting: await Setting.findOne().lean() });
});

app.get('/portfolio', (req, res) => res.redirect('/#portfolio'))
app.get('/packages', (req, res) => res.redirect('/#packages'))

app.get('/about', async (req, res) => {
    const [siteSetting, members] = await Promise.all([
      Setting.findOne().lean(),
      TeamMember.ordered({ published: true }).select('name image avatarIcon position bio skills contacts').lean()
    ])
    res.render('about', { siteSetting, members, safeImage: TeamMember.safeImage, contactHref: TeamMember.contactHref })
});

app.get('/contact', async (req, res) => {
    const feedback = req.flash('contact')
    if (feedback) res.set('Cache-Control', 'private, no-store')
    res.render('contact', { feedback, siteSetting: await Setting.findOne().lean() });
});
module.exports = app
