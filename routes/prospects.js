const router = require('express').Router()
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const Prospect = require('../models/prospect.model')
const Client = require('../models/client.model')
const Ticket = require('../models/Ticket.model')
const Project = require('../models/project.model')
const { dateKey, validDateKey, phoneKey, contactMatch } = require('../controllers/crm')
const { requireAdminAuth } = require('../middlewares/auth')
const base = '/sw-admin/prospects'
const clean = value => typeof value === 'string' ? value.trim() : ''
const phone = phoneKey

router.get(base, requireAdminAuth, async (req, res) => {
  const q = clean(req.query.q).slice(0, 100)
  const stage = Prospect.stages.includes(req.query.stage) ? req.query.stage : ''
  const follow = ['due', 'converted', 'unconverted'].includes(req.query.follow) ? req.query.follow : ''
  const today = dateKey()
  const due = { client: null, nextFollowUp: { $lte: today, $gt: '' }, stage: { $nin: ['توافق شد','عدم همکاری'] } }
  const filter = follow === 'due' ? { ...due, ...(stage ? { stage: { $eq: stage, $nin: ['توافق شد','عدم همکاری'] } } : {}) } : { ...(stage ? {stage} : {}), ...(follow === 'converted' ? {client: {$ne:null}} : follow === 'unconverted' ? {client:null} : {}) }
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    filter.$or = [{ company: rx }, { email: rx }, { $expr: { $regexMatch: {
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
    Prospect.countDocuments(), Prospect.countDocuments({client:{$ne:null}}), Prospect.countDocuments(due)
  ])
  res.render('admin/Prospects', { rows, q, stage, page, pages, stages: Prospect.stages, base, follow, total, converted, dueCount, today })
})

async function renderFile(req, res, person, error = '', source = null) {
  req.session.prospectToken ||= randomUUID()
  const contact = contactMatch(person)
  const access = res.locals.access
  const [matchingClients, matchingProspects, linkedClient, projects, tickets] = await Promise.all([
    person._id && !person.client && access('clients') === 'edit' && contact
      ? Client.find({ ...contact, isActive:true }).select('name company email phone').limit(20).lean() : [],
    source && contact ? Prospect.find(contact).select('firstName lastName company phone email client').limit(20).lean() : [],
    person.client && access('clients') ? Client.findById(person.client).select('name company isActive').lean() : null,
    person.client && access('projects') ? Project.find({client:person.client}).select('title status progress deadline sourceProspect').sort({createdAt:-1}).limit(25).lean() : [],
    person._id && access('tickets') ? Ticket.find({prospect:person._id}).select('ticketNo subject status client').sort({createdAt:-1}).limit(25).lean() : []
  ])
  res.status(error ? 422 : 200).render('admin/Prospect', {
    person, base, stages: Prospect.stages, token: req.session.prospectToken,
    error, draft: clean(req.body?.report) || (source && !req.body?.token ? clean(source.messages?.find(m => m.sender === 'client')?.body).slice(0,10000) : ''),
    matchingClients, matchingProspects, linkedClient, projects, tickets, source
  })
}

async function sourceTicket(req,res,id) {
  if (res.locals.access('tickets') !== 'edit' || res.locals.access('prospects') !== 'edit') {
    res.sendStatus(403); return null
  }
  if (!mongoose.isObjectIdOrHexString(id)) { res.sendStatus(404); return null }
  const ticket = await Ticket.findById(id).lean()
  if (!ticket) { res.sendStatus(404); return null }
  if (ticket.prospect) {
    if (await Prospect.exists({_id:ticket.prospect})) {
      res.redirect(303,base+'/'+ticket.prospect); return null
    }
    // Never silently overwrite an existing relationship.
    res.status(409).send('ارتباط قبلی تیکت نیاز به بررسی دارد.'); return null
  }
  if (ticket.client) {
    if (res.locals.access('clients')) res.redirect(303,'/sw-admin/clients/'+ticket.client)
    else res.status(409).send('این تیکت به یک مشتری ثبت شده متصل است.')
    return null
  }
  return ticket
}
async function attachTicket(ticket, person) {
  const fields = { prospect:person._id }
  if (person.client) fields.client = person.client
  return Ticket.updateOne({_id:ticket._id, prospect:null, client:null},{$set:fields})
}

async function connectConvertedTickets(personId, clientId) {
  // Do not replace a ticket that somebody has already assigned to a customer.
  await Ticket.updateMany({prospect:personId,client:null},{$set:{client:clientId}})
}

router.get(base + '/:id', requireAdminAuth, async (req, res) => {
  if (req.params.id === 'new') {
    if (res.locals.readOnly) return res.sendStatus(403)
    if (req.query.ticket !== undefined) {
      const ticket = await sourceTicket(req,res,req.query.ticket)
      if (!ticket) return
      const [firstName,...rest] = clean(ticket.requesterName).split(/\s+/)
      return renderFile(req,res,{firstName,lastName:rest.join(' '),phone:phone(ticket.requesterPhone),email:ticket.requesterEmail,need:clean(ticket.subject).slice(0,300),stage:'جدید',reports:[]},'',ticket)
    }
    return renderFile(req, res, { reports: [] })
  }
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
  const person = await Prospect.findById(req.params.id).lean()
  if (!person) return res.sendStatus(404)
  return renderFile(req, res, person)
})

router.post(base + '/link-ticket', requireAdminAuth, async (req,res) => {
  if (!req.body?.token || req.body.token !== req.session.prospectToken) return res.sendStatus(403)
  const ticket = await sourceTicket(req,res,req.body.sourceTicket)
  if (!ticket) return
  if (!mongoose.isObjectIdOrHexString(req.body.prospectId)) return res.sendStatus(400)
  const contact=contactMatch({phone:ticket.requesterPhone,email:ticket.requesterEmail})
  if (!contact) return res.sendStatus(400)
  const person=await Prospect.findOne({_id:req.body.prospectId,...contact})
  if (!person) return res.status(400).send('مشتری بالقوه انتخاب شده با اطلاعات تیکت همخوانی ندارد.')
  const result=await attachTicket(ticket,person)
  if (!result.matchedCount) return res.status(409).send('ارتباط تیکت تغییر کرده است. دوباره بررسی کنید.')
  res.redirect(303,base+'/'+person.id)
})

router.post([base, base + '/:id'], requireAdminAuth, async (req, res) => {
  const { id } = req.params
  const body = req.body || {}
  if (!body.token || body.token !== req.session.prospectToken) return res.sendStatus(403)
  if (id && !mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404)
  let source = null
  if (!id && body.sourceTicket) {
    source = await sourceTicket(req,res,body.sourceTicket)
    if (!source) return
  }
  const fields = {
    firstName: clean(body.firstName), lastName: clean(body.lastName),
    phone: phone(clean(body.phone)), company: clean(body.company),
    need: clean(body.need), stage: clean(body.stage)
  }
  const email = clean(body.email).toLowerCase()
  if (email) fields.email = email
  const next = clean(body.nextFollowUp)
  if (next && !validDateKey(next)) return res.status(400).send('تاریخ پیگیری معتبر نیست')
  if (next) fields.nextFollowUp = next
  const text = clean(body.report)
  const report = { text, stage: fields.stage, author: req.session.user.name, authorId: req.session.user.id }
  try {
    let person
    if (id) {
      const update = { $set: fields }
      if (!next || (!email && Object.hasOwn(body,'email'))) update.$unset = { ...(!next ? {nextFollowUp:1} : {}), ...(!email && Object.hasOwn(body,'email') ? {email:1} : {}) }
      if (text) update.$push = { reports: report }
      person = await Prospect.findByIdAndUpdate(id, update, { runValidators: true }).select('_id')
      if (!person) return res.sendStatus(404)
    } else {
      if (source) {
        // Same source ticket always maps to the same new lead, even if submitted twice.
        const existing = await Prospect.findById(source._id).lean()
        if (existing && String(existing.sourceTicket) !== String(source._id)) return res.sendStatus(409)
        try {
          person = existing || await Prospect.findOneAndUpdate({_id:source._id,sourceTicket:source._id},
            {$setOnInsert:{...fields,sourceTicket:source._id,reports:text?[report]:[]}},
            {upsert:true,returnDocument:'after',runValidators:true,setDefaultsOnInsert:true})
        } catch(error) {
          if(error.code!==11000)throw error
          person=await Prospect.findOne({_id:source._id,sourceTicket:source._id})
        }
        if(!person)return res.sendStatus(409)
        const linked = await attachTicket(source,person)
        if(!linked.matchedCount) {
          const current = await Ticket.findById(source._id).select('prospect client').lean()
          if(current?.prospect) return res.redirect(303,base+'/'+current.prospect)
          return res.status(409).send('ارتباط تیکت تغییر کرده است. دوباره بررسی کنید.')
        }
      } else person = await Prospect.create({ ...fields, reports: text ? [report] : [] })
    }
    req.actionNotice = { message: text ? 'گزارش گفت‌وگو ثبت شد.' : 'اطلاعات مشتری ذخیره شد.' }
    res.redirect(303, base + '/' + person._id)
  } catch (err) {
    if (!(err instanceof mongoose.Error.ValidationError)) throw err
    const current = id ? await Prospect.findById(id).lean() : { reports: [] }
    if (!current) return res.sendStatus(404)
    return renderFile(req, res, { ...current, ...fields }, err.errors.phone
      ? 'شماره تلفن را با ۷ تا ۱۵ رقم وارد کنید.' : 'نام، نام خانوادگی، ایمیل، مرحله و طول متن را بررسی کنید.', source)
  }
})

router.post(base + '/:id/convert', requireAdminAuth, async (req, res) => {
  if (res.locals.access('clients') !== 'edit' || !req.body?.token || req.body.token !== req.session.prospectToken) return res.sendStatus(403)
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
  const person = await Prospect.findById(req.params.id)
  if (!person) return res.sendStatus(404)
  if (person.client) {
    try { await connectConvertedTickets(person._id,person.client) } catch(error) { console.warn('CRM sync pending',error.name); return renderFile(req,res,person.toObject(),'مشتری ثبت شده است؛ اتصال برخی تیکت ها کامل نشد. دوباره تلاش کنید.') }
    return res.redirect(303, base + '/' + person.id)
  }
  if (person.stage !== 'توافق شد') return renderFile(req,res,person.toObject(),'ابتدا مرحله مذاکره را روی توافق شد قرار دهید.')
  let client = await Client.findOne({sourceProspect:person._id})
  if (!client) {
    const link = clean(req.body.clientId)
    const contact = contactMatch(person)
    const matches = contact ? await Client.find({...contact,isActive:true}).select('_id').lean() : []
    if (link) {
      if (!matches.some(item=>String(item._id) === link)) return renderFile(req,res,person.toObject(),'مشتری انتخاب شده معتبر نیست.')
      client = await Client.findOne({_id:link,isActive:true})
    } else if (matches.length) {
      return renderFile(req,res,person.toObject(),'یک مشتری با همین شماره یا ایمیل وجود دارد. برای جلوگیری از ثبت تکراری، مشتری موجود را انتخاب کنید.')
    } else {
      try {
        client = await Client.findOneAndUpdate({sourceProspect:person._id}, {$setOnInsert:{
          sourceProspect:person._id, name:person.firstName+' '+person.lastName,
          company:person.company, phone:person.phone, ...(person.email ? {email:person.email} : {}), notes:person.need, isActive:true
        }},{upsert:true,returnDocument:'after',runValidators:true,setDefaultsOnInsert:true})
      } catch (error) {
        if (error.code !== 11000) throw error
        client = await Client.findOne({sourceProspect:person._id})
      }
    }
  }
  if (!client) return renderFile(req,res,person.toObject(),'ثبت مشتری انجام نشد. دوباره تلاش کنید.')
  const converted = await Prospect.findOneAndUpdate({_id:person._id,client:null,stage:'توافق شد'},{$set:{client:client._id,convertedAt:new Date()},$unset:{nextFollowUp:1}},{returnDocument:'after'})
  const linked = converted || await Prospect.findById(person._id)
  if (!linked?.client) return res.status(409).send('مرحله یا ارتباط مشتری تغییر کرده است. دوباره پرونده را بررسی کنید.')
  try { await connectConvertedTickets(person._id,linked.client) } catch(error) { console.warn('CRM sync pending',error.name); return renderFile(req,res,linked.toObject(),'مشتری ثبت شد؛ اتصال برخی تیکت ها کامل نشد. دوباره تلاش کنید.') }
  req.actionNotice={message:'پرونده مشتری و درخواست های مرتبط متصل شدند.'}
  res.redirect(303, base + '/' + person.id)
})

module.exports = router
