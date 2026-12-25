const mongoose   = require('mongoose')
const TeamMember = require('../models/teamMember.model')
const { randomUUID } = require('node:crypto')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const app = require('express').Router()

// ─────────────────────────────────────────
//  ADMIN — TEAM MEMBERS
// ─────────────────────────────────────────
const teamPath = '/sw-admin/team'
app.use(teamPath, requireAdminAuth, async (req, res, next) => {
  req.session.teamToken ||= randomUUID()
  if (req.method === 'POST' && req.body?.token !== req.session.teamToken) {
    return res.status(403).send('مهلت ارسال فرم تمام شده است. صفحه را دوباره باز کنید.')
  }
  res.locals.teamToken = req.session.teamToken
  res.locals.safeImage = TeamMember.safeImage
  next()
})

app.get(teamPath, async (req, res) => {
  res.render('admin/Team', { members: await TeamMember.ordered().lean() })
})

async function renderTeamForm(res, member, error = '', imageInput = '', removeImage = false) {
  return res.render('admin/team-form', { member, error, imageInput, removeImage })
}

app.get(teamPath + '/new', async (req, res) => {
  const last = await TeamMember.findOne({ removed: { $ne: true } }).sort({ order: -1 }).select('order').lean()
  const order = Math.min((last?.order ?? -1) + 1, Number.MAX_SAFE_INTEGER)
  return renderTeamForm(res, { published: true, order, skills: [], contacts: [] })
})

app.use(teamPath + '/:memberId', async (req, res, next) => {
  const id = req.params.memberId
  if (mongoose.isObjectIdOrHexString(id)) {
    req.teamMember = await TeamMember.findOne({ _id: id, removed: { $ne: true } })
  }
  if (!req.teamMember) return res.status(404).send('عضو تیم پیدا نشد.')
  next()
})

app.get(teamPath + '/:memberId/edit', (req, res) => renderTeamForm(res, req.teamMember))

function teamFields(body) {
  const scalar = value => {
    if (value == null) return ''
    if (typeof value !== 'string') throw new Error('ساختار ورودی معتبر نیست.')
    return value.trim()
  }
  const rows = value => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > 20) throw new Error('در هر بخش تا ۲۰ ردیف اضافه کنید.')
    return value.map(scalar)
  }
  const titles = rows(body.contactTitle), icons = rows(body.contactIcon), values = rows(body.contactValue)
  if (titles.length !== icons.length || titles.length !== values.length) throw new Error('اطلاعات راه ارتباطی را کامل کنید.')
  const contacts = titles.map((title, i) => ({ title, icon: icons[i], value: values[i] }))
  return {
    name: scalar(body.name), position: scalar(body.position), bio: scalar(body.bio),
    image: scalar(body.image), published: body.published === 'on', order: scalar(body.order),
    skills: rows(body.skills).filter(Boolean),
    contacts: contacts.filter(c => c.title || c.icon || c.value)
  }
}

async function saveTeamMember(req, res) {
  const member = req.teamMember || new TeamMember()
  let fields
  try {
    fields = teamFields(req.body)
  } catch (err) {
    return res.status(422).send(err.message)
  }
  const removeImage = req.body.removeImage === 'on'
  const draft = { ...member.toObject(), ...fields, slug: typeof req.body.pageSlug === 'string' ? req.body.pageSlug : member.slug, _id: req.teamMember?._id, image: member.image }
  const invalid = message => renderTeamForm(res.status(422), draft, message, fields.image, removeImage)
  if (fields.image && (fields.image.length > 2048 || TeamMember.safeImage(fields.image) !== fields.image || fields.image.startsWith('data:'))) {
    return invalid('برای تصویر، نشانی وب یا مسیر تصویر در سایت را وارد کنید.')
  }
  if (!/^\d+$/.test(fields.order) || !Number.isSafeInteger(Number(fields.order))) {
    return invalid('برای ترتیب نمایش، صفر یا یک عدد صحیح مثبت وارد کنید.')
  }
  const address = await require('../controllers/page-fields').address(TeamMember, member, req.body.pageSlug, fields.name)
  if (!address) return invalid('نشانی صفحه نامعتبر یا تکراری است.')
  member.set({ ...address, ...fields, image: fields.image || (removeImage ? '' : member.image) })
  try {
    await actions.save(req, member)
  } catch (err) {
    if (err.name !== 'ValidationError') throw err
    const error = 'نام، سمت و طول متن‌ها را بررسی کنید. برای هر راه ارتباطی، عنوان، نام آیکن معتبر و نشانی یا شماره را وارد کنید.'
    return invalid(error)
  }
  res.redirect(303, teamPath)
}

app.post(teamPath, saveTeamMember)
app.post(teamPath + '/:memberId/update', saveTeamMember)
app.post(teamPath + '/:memberId/delete', async (req, res) => {
  if (!await actions.removeMember(req, req.teamMember)) return res.status(409).send('عضو تیم تغییر کرده است.')
  res.redirect(303, teamPath)
})

module.exports = app
