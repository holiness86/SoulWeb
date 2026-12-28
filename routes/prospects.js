const router = require('express').Router()
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const Prospect = require('../models/prospect.model')
const Client = require('../models/client.model')
const { dateKey, validDateKey } = require('../controllers/crm')
const { requireAdminAuth } = require('../middlewares/auth')
const { toEnglishDigits } = require('../controllers/normalize')
const base = '/sw-admin/prospects'
const clean = value => typeof value === 'string' ? value.trim() : ''
const phone = value => toEnglishDigits(value).replace(/[\s()-]/g, '')

router.get(base, requireAdminAuth, async (req, res) => {
  const q = clean(req.query.q).slice(0, 100)
  const stage = Prospect.stages.includes(req.query.stage) ? req.query.stage : ''
  const follow = req.query.follow === 'due' ? 'due' : ''
  const today = dateKey()
  const due = { nextFollowUp: { $lte: today, $gt: '' }, stage: { $nin: ['توافق شد','عدم همکاری'] } }
  const filter = follow ? { ...due, ...(stage ? { stage: { $eq: stage, $nin: ['توافق شد','عدم همکاری'] } } : {}) } : stage ? { stage } : {}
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
  const [total, converted, dueCount] = await Promise.all([
    Prospect.countDocuments(), Prospect.countDocuments({convertedAt:{$exists:true}}), Prospect.countDocuments(due)
  ])
  res.render('admin/Prospects', { rows, q, stage, page, pages, stages: Prospect.stages, base, follow, total, converted, dueCount, today })
})

async function renderFile(req, res, person, error = '') {
  req.session.prospectToken ||= randomUUID()
  const matchingClients = person._id && !person.client && res.locals.access('clients') === 'edit'
    ? await Client.find({ phone: person.phone, isActive: true }).select('name company').limit(20).lean() : []
  res.status(error ? 422 : 200).render('admin/Prospect', {
    person, base, stages: Prospect.stages, token: req.session.prospectToken,
    error, draft: clean(req.body?.report), matchingClients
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
  return renderFile(req, res, person)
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
  const next = clean(body.nextFollowUp)
  if (next && !validDateKey(next)) return res.status(400).send('تاریخ پیگیری معتبر نیست')
  if (next) fields.nextFollowUp = next
  const text = clean(body.report)
  const report = { text, stage: fields.stage, author: req.session.user.name, authorId: req.session.user.id }
  try {
    let person
    if (id) {
      const update = { $set: fields }
      if (!next) update.$unset = { nextFollowUp: 1 }
      if (text) update.$push = { reports: report }
      person = await Prospect.findByIdAndUpdate(id, update, { runValidators: true }).select('_id')
      if (!person) return res.sendStatus(404)
    } else {
      person = await Prospect.create({ ...fields, reports: text ? [report] : [] })
    }
    req.actionNotice = { message: text ? 'گزارش گفت‌وگو ثبت شد.' : 'اطلاعات مشتری ذخیره شد.' }
    res.redirect(303, base + '/' + person._id)
  } catch (err) {
    if (!(err instanceof mongoose.Error.ValidationError)) throw err
    const current = id ? await Prospect.findById(id).lean() : { reports: [] }
    if (!current) return res.sendStatus(404)
    return renderFile(req, res, { ...current, ...fields }, err.errors.phone
      ? 'شماره تلفن را با ۷ تا ۱۵ رقم وارد کنید.' : 'نام، نام خانوادگی، مرحله و طول متن را بررسی کنید.')
  }
})

router.post(base + '/:id/convert', requireAdminAuth, async (req, res) => {
  if (res.locals.access('clients') !== 'edit' || !req.body?.token || req.body.token !== req.session.prospectToken) return res.sendStatus(403)
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
  const person = await Prospect.findById(req.params.id)
  if (!person) return res.sendStatus(404)
  if (person.client) return res.redirect(303, base + '/' + person.id)
  if (person.stage !== 'توافق شد') return renderFile(req,res,person.toObject(),'ابتدا مرحله مذاکره را روی توافق شد قرار دهید.')
  let client = await Client.findOne({sourceProspect:person._id})
  if (!client) {
    const link = clean(req.body.clientId)
    const matches = await Client.find({phone:person.phone,isActive:true}).select('_id').lean()
    if (link) {
      if (!matches.some(item=>String(item._id) === link)) return renderFile(req,res,person.toObject(),'مشتری انتخاب شده معتبر نیست.')
      client = await Client.findOne({_id:link,isActive:true})
    } else if (matches.length) {
      return renderFile(req,res,person.toObject(),'یک مشتری با همین شماره وجود دارد. برای جلوگیری از ثبت تکراری، مشتری موجود را انتخاب کنید.')
    } else {
      try {
        client = await Client.findOneAndUpdate({sourceProspect:person._id}, {$setOnInsert:{
          sourceProspect:person._id, name:person.firstName+' '+person.lastName,
          company:person.company, phone:person.phone, notes:person.need, isActive:true
        }},{upsert:true,returnDocument:'after',runValidators:true,setDefaultsOnInsert:true})
      } catch (error) {
        if (error.code !== 11000) throw error
        client = await Client.findOne({sourceProspect:person._id})
      }
    }
  }
  if (!client) return renderFile(req,res,person.toObject(),'ثبت مشتری انجام نشد. دوباره تلاش کنید.')
  await Prospect.updateOne({_id:person._id,client:null},{$set:{client:client._id,convertedAt:new Date()},$unset:{nextFollowUp:1}})
  res.redirect(303, base + '/' + person.id)
})

module.exports = router
