const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const images = require('./image-references')
const { unlink } = require('node:fs/promises')
const path = require('node:path')
const uploadStorage = require('./upload-storage')
const { isDeepStrictEqual } = require('node:util')

const schema = new mongoose.Schema({
  _id: String, owner: String, session: String, page: String, model: String, operation: String,
  key: mongoose.Schema.Types.ObjectId, version: Number, stamp: Date,
  previous: mongoose.Schema.Types.Mixed, unset: [String],
  expires: { type: Date, expires: 0 }
}, { minimize: false, versionKey: false })
const Receipt = mongoose.model('AdminUndo', schema)
const labels = { Service: 'خدمت', Project: 'پروژه', Client: 'مشتری', Ticket: 'تیکت', Invoice: 'فاکتور', Portfolio: 'نمونه‌کار',
  Package: 'بسته', Review: 'نظر', BlogPost: 'مقاله', Task: 'وظیفه', TeamMember: 'عضو تیم',
  User: 'نمایه', Setting: 'تنظیمات', Media: 'تصویر', Category: 'دسته‌بندی' }

const noticeFields = { Project: 'status', BlogPost: 'status', Portfolio: 'isPublished', Invoice: 'status', Client: 'isActive' }
async function notifyEntity(Model, doc, before) {
  if (!doc) return
  const push = require('./push')
  // New task/ticket creation is handled by the existing callers (including
  // public forms and recurring tasks). Changes are handled here exactly once.
  try {
    if (Model.modelName === 'Task' && before) {
      const previous = push.taskState(before)
      if (previous !== push.taskState(doc)) await push.taskStatus(doc, previous)
      return
    }
    if (Model.modelName === 'Ticket' && before) {
      if (String(before.assignedTo || '') !== String(doc.assignedTo || '') && doc.assignedTo) {
        await push.ticket(doc, 'تیکت به شما واگذار شد', 'assigned:' + doc.__v)
      }
      // Replies have their own notice; avoid a second toast if a reply also changes status.
      if ((before.messages?.length || 0) === (doc.messages?.length || 0) && before.status !== doc.status) {
        await push.ticketStatus(doc, before.status)
      }
      return
    }
    const field = noticeFields[Model.modelName]
    if (!field) return
    const previous = before ? (before[field] ?? Model.schema.path(field)?.defaultValue ?? null) : undefined
    if (before && previous === doc[field]) return
    await push.entity(Model.modelName, doc, previous)
  } catch (error) {
    console.warn('Optional entity notification failed', error.name)
  }
}

function guard(doc) {
  return { _id: doc._id, __v: doc.__v ?? null, updatedAt: doc.updatedAt ?? null }
}

async function remember(req, Model, operation, doc, previous, unset) {
  const name = labels[Model.modelName]
  const verb = { create: 'ثبت شد.', update: 'به‌روز شد.', delete: 'حذف شد.', tombstone: 'حذف شد.' }[operation]
  let message = name + ' ' + verb
  if (operation === 'create' && Model.modelName === 'Media') message = 'تصویر بارگذاری شد.'
  if (/\/(status|toggle|publish)$/.test(req.path)) message = 'وضعیت ' + name + ' تغییر کرد.'
  if (req.path.endsWith('/priority')) message = 'اولویت تیکت تغییر کرد.'
  if (req.path.endsWith('/reply')) message = 'پاسخ تیکت ثبت شد.'
  req.actionNotice = { message }
  try {
    const receipt = await Receipt.create({ _id: randomUUID(), session: req.sessionID, owner: req.session.user.id,
      page: req.permissionPage, model: Model.modelName, operation, key: doc._id, version: doc.__v, stamp: doc.updatedAt,
      previous, unset, expires: new Date(Date.now() + 60 * 60 * 1000) })
    req.actionNotice.undo = receipt.id
  } catch (err) {
    // The business write has already committed.
    console.error('Could not record admin undo:', err.message)
  }
}

async function recordChange(req, Model, before, doc) {
  const after = doc.toObject({ depopulate: true })
  const previous = {}, unset = []
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (['_id', '__v', 'updatedAt', 'password'].includes(key) || isDeepStrictEqual(before[key], after[key])) continue
    if (Object.hasOwn(before, key)) previous[key] = before[key]
    else unset.push(key)
  }
  await remember(req, Model, 'update', doc, previous, unset)
  await notifyEntity(Model, doc, before)
  if (previous.coverImage) await images.retire(previous.coverImage)
  return doc
}

async function change(req, Model, id, fields, options = {}) {
  const before = await Model.findById(id).lean()
  if (!before) return null
  const doc = await Model.findOneAndUpdate(guard(before), { ...fields, $inc: { __v: 1 } }, { runValidators: true, ...options, returnDocument: 'after' })
  if (!doc) throw Error('این مورد هم‌زمان ویرایش شده است.')
  return recordChange(req, Model, before, doc)
}

async function save(req, doc) {
  const Model = doc.constructor
  if (doc.isNew) {
    await doc.save()
    await remember(req, Model, 'create', doc)
    await notifyEntity(Model, doc)
  } else {
    const expected = guard(doc)
    const before = await Model.findOne(expected).lean()
    if (!before) throw Error('این مورد هم‌زمان ویرایش شده است.')
    doc.$where = { ...doc.$where, __v: expected.__v, updatedAt: expected.updatedAt }
    doc.increment()
    await doc.save()
    await recordChange(req, Model, before, doc)
  }
  return doc
}

function create(req, Model, values) { return save(req, new Model(values)) }

async function remove(req, Model, id, scope = {}) {
  const before = await Model.findOneAndDelete({ _id: id, ...scope }).lean()
  if (!before) return null
  await remember(req, Model, 'delete', before, before)
  return before
}

async function removeMember(req, member) {
  const Model = member.constructor
  if (!member.legacyKey) return remove(req, Model, member._id)
  const tombstone = { _id: member._id, legacyKey: member.legacyKey, removed: true,
    __v: (member.__v || 0) + 1, updatedAt: new Date() }
  const before = await Model.collection.findOneAndReplace(guard(member), tombstone)
  if (before) await remember(req, Model, 'tombstone', tombstone, before)
  return before
}

async function used(receipt) {
  if (receipt.model === 'Media') {
    const media = await mongoose.model('Media').findById(receipt.key).lean()
    if (!media) return true
    const url = media.url
    if (!/^\/uploads\/media\/[a-f0-9-]{36}[.][a-z0-9]+$/i.test(url)) return true
    return images.referenced(mongoose.connection.db, url, true)
  }
  const links = {
    Client: ['Project.client', 'Invoice.client', 'Ticket.client', 'Review.client', 'Portfolio.client'],
    Project: ['Portfolio.project', 'Review.project', 'Task.project', 'Invoice.project', 'Expense.project', 'Ticket.project', 'RecurringTask.project'],
    Category: ['Project.category', 'Client.category']
  }
  for (const link of links[receipt.model] || []) {
    const [model, field] = link.split('.')
    if (await mongoose.model(model).exists({ [field]: receipt.key })) return true
  }
  if (receipt.model === 'Category') {
    const category = await mongoose.model('Category').findById(receipt.key).lean()
    if (category?.type === 'portfolio' && (await mongoose.model('Portfolio').exists({ category: category.slug }) ||
        await mongoose.model('Service').exists({ portfolioCategory: category.slug }))) return true
    if (category?.type === 'blog' && await mongoose.model('BlogPost').exists({ category: category.slug })) return true
    if (category?.type === 'service' && await mongoose.model('Service').exists({ category: category.slug })) return true
  }
  return false
}

async function undo(req, res) {
  if (req.get('X-SW-Undo') !== '1') return res.sendStatus(403)
  const filter = { _id: req.params.token, owner: req.session.user.id, session: req.sessionID, expires: { $gt: new Date() } }
  const receipt = await Receipt.findOne(filter).lean()
  const conflict = () => res.status(409).json({ message: 'بازگردانی ممکن نیست. این مورد تغییر کرده یا در حال استفاده است.' })
  if (!receipt) return res.status(410).json({ message: 'مهلت بازگردانی تمام شده یا تغییر قبلاً برگردانده شده است.' })
  if (!res.locals.manageAccounts && (!receipt.page || res.locals.access(receipt.page) !== 'edit')) return res.sendStatus(403)
  if (receipt.operation === 'create' && await used(receipt)) return conflict()
  if (!(await Receipt.deleteOne(filter)).deletedCount) return conflict()
  const collection = mongoose.model(receipt.model).collection
  const expected = { _id: receipt.key, __v: receipt.version ?? null, updatedAt: receipt.stamp ?? null }
  const previous = receipt.previous || {}
  try {
    if (receipt.operation === 'create') {
      const deleted = await collection.findOneAndDelete(expected)
      if (!deleted) return conflict()
      if (receipt.model === 'Media' && deleted.url === '/uploads/media/' + deleted.filename && /^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(deleted.filename)) {
        await unlink(path.join(uploadStorage.directory('media'), deleted.filename)).catch(err => {
          if (err.code !== 'ENOENT') throw err
        })
      }
    } else if (receipt.operation === 'delete' || receipt.operation === 'tombstone') {
      const restored = { ...previous, __v: (receipt.version || 0) + 1, updatedAt: new Date() }
      if (receipt.operation === 'delete') await collection.insertOne(restored)
      else if (!(await collection.replaceOne(expected, restored)).matchedCount) return conflict()
    } else {
      const update = { $set: { ...previous, updatedAt: new Date() }, $inc: { __v: 1 } }
      if (receipt.unset?.length) update.$unset = Object.fromEntries(receipt.unset.map(key => [key, '']))
      if (!(await collection.updateOne(expected, update)).matchedCount) return conflict()
      if (noticeFields[receipt.model] && Object.hasOwn(previous, noticeFields[receipt.model])) {
        try {
          const Model = mongoose.model(receipt.model)
          // Version is incremented by the existing undo operation.
          const doc = await Model.findById(receipt.key).lean()
          if (doc) await require('./push').entity(receipt.model, doc, null)
        } catch (error) { console.warn('Optional undo notification failed', error.name) }
      }
      if (receipt.model === 'User') Object.assign(req.session.user, { ...('name' in previous && { name: previous.name }), ...('email' in previous && { email: previous.email }) })
    }
  } catch (err) {
    if (err.code === 11000) return conflict()
    throw err
  }
  res.json({ message: 'تغییر برگردانده شد.', model: receipt.model, key: receipt.key, operation: receipt.operation })
}

function notices(req, res, next) {
  if (!req.session.user) return next()
  if (req.method === 'GET') {
    const pending = req.session.actionNotice
    if (pending && pending.path === req.originalUrl.split('?')[0]) {
      res.locals.actionNotice = pending.notice
      delete req.session.actionNotice
    }
    return next()
  }
  const render = res.render.bind(res)
  res.render = (view, options, ...args) => {
    if (res.statusCode >= 400) res.locals.actionNotice = { type: 'error', message: options?.error || res.locals.uploadError || 'اطلاعات فرم را بررسی کنید.' }
    return render(view, options, ...args)
  }
  const send = res.send.bind(res)
  res.send = body => {
    if (res.statusCode >= 400 && req.get('Sec-Fetch-Mode') === 'navigate' && typeof body === 'string' && !body.trimStart().startsWith('<') && !res.get('Content-Type')?.includes('json')) {
      return res.render('admin/action-error', { error: body })
    }
    return send(body)
  }
  const json = res.json.bind(res)
  res.json = body => {
    if (res.statusCode < 300 && req.actionNotice) res.set('X-SW-Notice', encodeURIComponent(JSON.stringify(req.actionNotice)))
    return json(body)
  }
  const redirect = res.redirect.bind(res)
  res.redirect = (...args) => {
    const url = new URL(args[args.length - 1], 'http://local')
    if (req.actionNotice && !url.searchParams.has('error') && (url.pathname === '/sw-admin' || url.pathname.startsWith('/sw-admin/')) && url.pathname !== '/sw-admin/login') {
      req.session.actionNotice = { path: url.pathname, notice: req.actionNotice }
    }
    return redirect(...args)
  }
  next()
}
module.exports = { used, change, create, save, remove, removeMember, undo, notices }
