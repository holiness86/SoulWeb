const router = require('express').Router()
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const Prospect = require('../models/prospect.model')
const { requireAdminAuth } = require('../middlewares/auth')
const { toEnglishDigits } = require('../controllers/normalize')
const base = '/sw-admin/prospects'
const clean = value => typeof value === 'string' ? value.trim() : ''
const phone = value => toEnglishDigits(value).replace(/[\s()-]/g, '')

router.get(base, requireAdminAuth, async (req, res) => {
  const q = clean(req.query.q).slice(0, 100)
  const stage = Prospect.stages.includes(req.query.stage) ? req.query.stage : ''
  const filter = stage ? { stage } : {}
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    filter.$or = [{ company: rx }, { $expr: { $regexMatch: {
      input: { $concat: ['$firstName', ' ', '$lastName'] }, regex: rx
    } } }]
    if (/^\+?\d+$/.test(phone(q))) filter.$or.push({ phone: new RegExp(phone(q).replace('+', '\\+')) })
  }
  const limit = 20
  const pages = Math.ceil(await Prospect.countDocuments(filter) / limit)
  const page = Math.max(1, Math.min(pages, parseInt(req.query.page, 10) || 1))
  const rows = await Prospect.find(filter).select('-reports').sort({ updatedAt: -1, _id: -1 })
    .skip((page - 1) * limit).limit(limit).lean()
  res.render('admin/Prospects', { rows, q, stage, page, pages, stages: Prospect.stages, base })
})

function renderFile(req, res, person, error = '') {
  req.session.prospectToken ||= randomUUID()
  res.status(error ? 422 : 200).render('admin/Prospect', {
    person, base, stages: Prospect.stages, token: req.session.prospectToken,
    error, draft: clean(req.body?.report)
  })
}

router.get(base + '/:id', requireAdminAuth, async (req, res) => {
  if (req.params.id === 'new') {
    if (res.locals.readOnly) return res.sendStatus(403)
    return renderFile(req, res, { reports: [] })
  }
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
  const person = await Prospect.findById(req.params.id).lean()
  if (!person) return res.sendStatus(404)
  renderFile(req, res, person)
})

router.post([base, base + '/:id'], requireAdminAuth, async (req, res) => {
  const { id } = req.params
  const body = req.body || {}
  if (!body.token || body.token !== req.session.prospectToken) return res.sendStatus(403)
  if (id && !mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404)
  const fields = {
    firstName: clean(body.firstName), lastName: clean(body.lastName),
    phone: phone(clean(body.phone)), company: clean(body.company),
    need: clean(body.need), stage: clean(body.stage)
  }
  const text = clean(body.report)
  const report = { text, stage: fields.stage, author: req.session.user.name, authorId: req.session.user.id }
  try {
    let person
    if (id) {
      const update = { $set: fields }
      if (text) update.$push = { reports: report }
      person = await Prospect.findByIdAndUpdate(id, update, { runValidators: true }).select('_id')
      if (!person) return res.sendStatus(404)
    } else {
      person = await Prospect.create({ ...fields, reports: text ? [report] : [] })
    }
    req.actionNotice = { message: text ? 'گزارش مکالمه بایگانی شد.' : 'اطلاعات مشتری ذخیره شد.' }
    res.redirect(303, base + '/' + person._id)
  } catch (err) {
    if (!(err instanceof mongoose.Error.ValidationError)) throw err
    const current = id ? await Prospect.findById(id).lean() : { reports: [] }
    if (!current) return res.sendStatus(404)
    renderFile(req, res, { ...current, ...fields }, err.errors.phone
      ? 'شماره تلفن باید بین ۷ تا ۱۵ رقم باشد.' : 'نام، نام خانوادگی، مرحله و طول متن را بررسی کنید.')
  }
})

module.exports = router
