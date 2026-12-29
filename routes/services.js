const app = require('express').Router()
const Service = require('../models/service.model')
const { presentService } = require('../controllers/brand-copy')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const { address, cover } = require('../controllers/page-fields')
const icons = require('../public/assets/css/icons-1.13.1/font/bootstrap-icons.json')
const base = '/sw-admin/services'
const {categoryOptions} = require('../controllers/portfolio-directory')

app.use(base, requireAdminAuth)
app.param('serviceId', async (req, res, next, id) => {
  if (/^[a-f0-9]{24}$/i.test(id)) req.service = await Service.findById(id)
  if (!req.service) return res.status(404).render('404')
  next()
})
app.get(base, async (req, res) => {
  const items = await Service.find().sort({ order: 1, _id: 1 }).lean()
  res.render('admin/services', { items, item: null })
})
app.get([base + '/new', base + '/:serviceId/edit'], async (req, res) => {
  res.render('admin/services', { item: req.service ? presentService(req.service.toObject()) : { order: 0, icon: 'grid' }, portfolioCategories: await categoryOptions() })
})
app.post([base, base + '/:serviceId/update'], async (req, res) => {
  const item = req.service || new Service()
  const body = req.body || {}
  if (Object.values(body).some(v => typeof v !== 'string')) return res.status(422).send('مقادیر فرم را بررسی کنید.')
  const { title = '', summary = '', description = '', icon = '', order } = body
  const portfolioCategories=await categoryOptions()
  const deliverables=(body.deliverables??item.deliverables??'').trim()
  const process=(body.process??item.process??'').trim()
  const portfolioCategory=(body.portfolioCategory??item.portfolioCategory??'').trim()
  const path = await address(Service, item, body.pageSlug, title)
  const image = await cover(body, item)
  const fields = { title: title.trim(), summary: summary.trim(), description: description.trim(), deliverables, process, portfolioCategory,
    order: Number(order), published: body.published === 'on', icon: icon.trim() || 'grid' }
  if (!path || !image || !fields.title || fields.title.length > 120 || summary.length > 300 ||
      description.length > 10000 || deliverables.length>2000 || process.length>2000 ||
      portfolioCategory.length>120 || (portfolioCategory && portfolioCategory!==item.portfolioCategory && !portfolioCategories.some(row=>row.slug===portfolioCategory)) || !Object.hasOwn(icons, fields.icon) ||
      !/^\d+$/.test(order) || !Number.isSafeInteger(fields.order)) {
    return res.status(422).render('admin/services', {
      item: { ...item.toObject(), ...fields, _id: req.service?._id, slug: body.pageSlug },
      portfolioCategories, error: 'عنوان، نشانی یکتا، نام آیکن، ترتیب، تصویر و اطلاعات تکمیلی را بررسی کنید.'
    })
  }
  item.set({ ...fields, ...path, ...image })
  await actions.save(req, item)
  res.redirect(303, base)
})
app.post(base + '/:serviceId/delete', async (req, res) => {
  await actions.remove(req, Service, req.service._id)
  res.redirect(303, base)
})
module.exports = app
