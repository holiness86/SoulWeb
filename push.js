const mongoose = require('mongoose')
const webpush = require('web-push')
const { createHash, ECDH } = require('node:crypto')
const User = require('./models/user.model')
const { permissionFor } = require('./middlewares/auth')

const Device = mongoose.model('PushDevice', new mongoose.Schema({
  _id: String, endpoint: String, keys: { auth: String, p256dh: String },
  user: { type: mongoose.Schema.Types.ObjectId, index: true }, session: String, accessVersion: Number, ticketUntil: Date,
  expires: { type: Date, expires: 0 }
}, { timestamps: true }))
const Credentials = mongoose.model('PushCredentials', new mongoose.Schema({
  _id: String, publicKey: String, privateKey: String
}))
const hash = value => createHash('sha256').update(value).digest('hex')
let pending
async function credentials() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env
  if (publicKey || privateKey) {
    webpush.setVapidDetails(subject(), publicKey, privateKey)
    return { publicKey, privateKey }
  }
  return Credentials.findOneAndUpdate({ _id: 'v1' },
    { $setOnInsert: webpush.generateVAPIDKeys() }, { upsert: true, returnDocument: 'after' }).lean()
}
const subject = () => process.env.VAPID_SUBJECT || 'https://solweb.ir'
function keys() {
  return pending ||= credentials().catch(error => { pending = null; throw error })
}
async function hasAccess(id, version) {
  if (!id) return false
  const user = await User.findOne({ _id: id, isActive: true }).select('accessVersion').lean()
  return Boolean(user && (user.accessVersion || 0) === (version || 0))
}

function parseSubscription(input) {
  try {
    const { endpoint, keys: { auth, p256dh } } = input
    if (typeof endpoint !== 'string' || endpoint.length > 4096) return
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        !/^(fcm\.googleapis\.com|(?:[\w-]+\.)*push\.services\.mozilla\.com|(?:[\w-]+\.)*push\.apple\.com|(?:[\w-]+\.)*notify\.windows\.com)$/.test(url.hostname)) return
    if (typeof auth !== 'string' || typeof p256dh !== 'string' ||
        !/^[\w-]{22}$/.test(auth) || !/^[\w-]{87}$/.test(p256dh)) return
    ECDH.convertKey(Buffer.from(p256dh, 'base64url'), 'prime256v1')
    return { _id: hash(endpoint), endpoint, keys: { auth, p256dh } }
  } catch { return }
}

function install(app) {
  // Account preferences are personal, not site-wide settings. Revalidate the
  // session on every read/write even for members without Settings page access.
  app.get('/sw-admin/api/notifications/preferences', async (req, res) => {
    try {
      const user = await preferenceUser(req)
      if (!user) return res.sendStatus(403)
      res.set('Cache-Control', 'no-store').json(preferenceView(user))
    } catch (error) { warn(error); res.status(503).json({ message: 'تنظیمات اعلان در دسترس نیست.' }) }
  })
  app.post('/sw-admin/api/notifications/preferences', async (req, res) => {
    if (!req.is('application/json') || req.get('X-SW-Notifications') !== '1' ||
        (req.get('Sec-Fetch-Site') && req.get('Sec-Fetch-Site') !== 'same-origin')) return res.sendStatus(403)
    try {
      const user = await preferenceUser(req)
      if (!user) return res.sendStatus(403)
      const input = req.body?.preferences
      const fields = preferenceUpdate(user, input)
      if (!fields) return res.status(400).json({ message: 'تنظیمات اعلان معتبر نیست.' })
      if (Object.keys(fields).length) {
        const result = await User.updateOne({ _id: user._id, isActive: true,
          accessVersion: user.accessVersion == null ? { $in: [null, 0] } : user.accessVersion },
          { $set: fields })
        if (!result.matchedCount) return res.sendStatus(403)
      }
      const updated = await preferenceUser(req)
      if (!updated) return res.sendStatus(403)
      res.set('Cache-Control', 'no-store').json(preferenceView(updated))
    } catch (error) { warn(error); res.status(503).json({ message: 'تنظیمات اعلان ذخیره نشد.' }) }
  })
  app.get('/sw-admin/api/push/key', async (req, res) => {
    if (!await hasAccess(req.session.user?.id, req.session.user?.accessVersion)) return res.sendStatus(403)
    res.set('Cache-Control', 'no-store').json({ publicKey: (await keys()).publicKey })
  })
  app.post('/sw-admin/api/push', async (req, res) => {
    if (!req.is('application/json') || req.get('X-Push') !== '1' ||
        (req.get('Sec-Fetch-Site') && req.get('Sec-Fetch-Site') !== 'same-origin')) return res.sendStatus(403)
    const { enabled, subscription, account } = req.body || {}
    const device = parseSubscription(subscription)
    if (!device || typeof enabled !== 'boolean') return res.sendStatus(400)
    const id = req.session.user?.id
    if (account !== String(id) || !await hasAccess(id, req.session.user?.accessVersion)) return res.sendStatus(403)
    const filter = { _id: device._id, 'keys.auth': device.keys.auth, 'keys.p256dh': device.keys.p256dh }
    if (!enabled) {
      await Device.deleteOne({ ...filter, user: id })
      return res.json({ enabled: false })
    }
    try {
      // Keep the original expiry field for already subscribed browsers.
      await Device.updateOne(filter, { $set: {
        endpoint: device.endpoint, user: id, session: hash(req.sessionID),
        accessVersion: req.session.user.accessVersion || 0,
        ticketUntil: req.session.cookie.expires, expires: req.session.cookie.expires
      } }, { upsert: true })
      res.json({ enabled: true })
    } catch (error) {
      if (error.code === 11000) return res.sendStatus(409)
      throw error
    }
  })
}

// One durable inbox entry per event and recipient. The unique key also
// prevents duplicate reminders after a restart or on multiple app instances.
const schema = new mongoose.Schema({
  _id: String, user: mongoose.Schema.Types.ObjectId, page: String,
  entity: mongoose.Schema.Types.ObjectId, title: String, body: String, kind: String,
  deadline: Date, digestDay: String, pending: Boolean, retryAt: Date, attempts: Number,
  expires: { type: Date, expires: 0 }
}, { timestamps: true })
schema.index({ user: 1, createdAt: -1 })
schema.index({ pending: 1, retryAt: 1 })
const Notice = mongoose.model('AdminNotice', schema)
const Task = require('./models/task.model')
const Ticket = require('./models/Ticket.model')
const Invoice = require('./models/invoice.model')
const models = { tasks: Task, invoices: Invoice, tickets: Ticket,
  projects: require('./models/project.model'), blog: require('./models/blogPost.model'),
  portfolio: require('./models/portfolio.model') }
const kinds = Object.freeze({
  projectsCreated: { page: 'projects', title: 'پروژه جدید' },
  projectsStatus: { page: 'projects', title: 'تغییر وضعیت پروژه' },
  blogCreated: { page: 'blog', title: 'مقاله جدید' },
  blogStatus: { page: 'blog', title: 'تغییر وضعیت مقاله' },
  portfolioCreated: { page: 'portfolio', title: 'نمونه کار جدید' },
  portfolioStatus: { page: 'portfolio', title: 'تغییر وضعیت نمونه کار' },
  invoicesCreated: { page: 'invoices', title: 'فاکتور جدید' },
  invoicesStatus: { page: 'invoices', title: 'تغییر وضعیت فاکتور' },
  tasksCreated: { page: 'tasks', title: 'وظیفه جدید' },
  tasksDue: { page: 'tasks', title: 'یادآوری مهلت وظیفه' },
  ticketsCreated: { page: 'tickets', title: 'تیکت جدید' },
  ticketsAssigned: { page: 'tickets', title: 'واگذاری تیکت' },
  ticketsReply: { page: 'tickets', title: 'پاسخ تیکت' },
  operationsTasks:{page:'tasks',title:'جمع بندی وظایف معوق'},
  operationsTickets:{page:'tickets',title:'جمع بندی تیکت های نیازمند رسیدگی'},
  operationsProjects:{page:'projects',title:'جمع بندی موعد پروژه ها'},
  operationsCrm:{page:'prospects',title:'یادآوری پیگیری CRM'},
  operationsInvoices:{page:'invoices',title:'یادآوری فاکتورهای معوق'},
  operationsReports:{page:'dailyreports',title:'یادآوری گزارش روزانه'}
})
const entityKinds = {
  Project: { page: 'projects', field: 'status', labels: { active: 'در حال انجام', review: 'در حال بررسی', done: 'انجام شده', hold: 'متوقف', cancelled: 'لغو شده' } },
  BlogPost: { page: 'blog', field: 'status', labels: { draft: 'پیش نویس', published: 'منتشر شده', archived: 'بایگانی شده' } },
  Portfolio: { page: 'portfolio', field: 'isPublished', labels: { true: 'منتشر شده', false: 'پیش نویس' } },
  Invoice: { page: 'invoices', field: 'status', labels: { draft: 'پیش نویس', sent: 'ارسال شده', paid: 'پرداخت شده', overdue: 'معوق', cancelled: 'لغو شده' } }
}
function noticeKind(item) {
  if (Object.hasOwn(kinds, item.kind)) return item.kind
  if (item.page === 'tasks') return item.deadline ? 'tasksDue' : 'tasksCreated'
  if (item.page === 'tickets') return /واگذار/.test(item.title) ? 'ticketsAssigned' : /پاسخ/.test(item.title) ? 'ticketsReply' : 'ticketsCreated'
  return item.page + 'Created'
}
function isEnabled(user, kind) {
  const value = user?.notificationPreferences
  return (value instanceof Map ? value.get(kind) : value?.[kind]) !== false
}
function preferenceView(user) {
  return { preferences: Object.entries(kinds).filter(([, item]) => permissionFor(user, item.page))
    .map(([key, item]) => ({ key, ...item, enabled: isEnabled(user, key) })) }
}
function preferenceUpdate(user, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const fields = {}
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(kinds, key) || typeof value !== 'boolean' || !permissionFor(user, kinds[key].page)) return null
    fields['notificationPreferences.' + key] = value
  }
  return fields
}
async function preferenceUser(req) {
  const session = req.session?.user
  if (!session?.id) return null
  const user = await User.findOne({ _id: session.id, isActive: true })
    .select('_id role permissions accessVersion notificationPreferences').lean()
  return user && (user.accessVersion || 0) === (session.accessVersion || 0) ? user : null
}
const assignedPage = page => page === 'tasks' || page === 'tickets'
const warn = error => console.warn('Panel notifications:', error.name, error.code || '')

const digestLinks={operationsTasks:'/sw-admin/tasks',operationsTickets:'/sw-admin/tickets',operationsProjects:'/sw-admin/projects',operationsCrm:'/sw-admin/prospects?follow=due',operationsInvoices:'/sw-admin/invoices',operationsReports:'/sw-admin/dailyreports'}
const validDigest=item=>Boolean(item.digestDay===day(new Date())&&Object.hasOwn(digestLinks,item.kind)&&kinds[item.kind].page===item.page)
function href(item) {
  if(item.digestDay&&Object.hasOwn(digestLinks,item.kind))return digestLinks[item.kind]
  return '/sw-admin/' + item.page + '#' + item.entity
}

async function current(item) {
  if(item.digestDay)return validDigest(item)
  const match = { _id: item.entity }
  if (!models[item.page]) return false
  if (assignedPage(item.page)) match.assignedTo = item.user
  if (item.deadline) {
    match.isDone = false
    match.dueDate = item.deadline
    if (day(item.deadline) < day(new Date())) return false
  }
  return models[item.page].exists(match)
}

async function send(item) {
  const [recipient, valid] = await Promise.all([
    User.findOne({ _id: item.user, isActive: true }).select('role permissions accessVersion notificationPreferences').lean(),
    current(item)
  ])
  if (!valid || !recipient || !permissionFor(recipient, item.page) ||
      !isEnabled(recipient, noticeKind(item))) return
  const now = new Date()
  const devices = await Device.find({ user: item.user, ticketUntil: { $gt: now }, expires: { $gt: now } }).lean()
  if (!devices.length) return
  const vapidDetails = { subject: subject(), ...(await keys()) }
  const payload = JSON.stringify({ title: item.title, body: item.body, url: href(item), tag: item._id })
  await Promise.all(devices.map(async device => {
    if ((recipient.accessVersion || 0) !== (device.accessVersion || 0)) return
    try {
      await webpush.sendNotification(device, payload, { vapidDetails, TTL: 3600, timeout: 10000 })
    } catch (error) {
      if (![404, 410].includes(error.statusCode)) throw error
      await Device.deleteOne({ _id: device._id, updatedAt: device.updatedAt })
    }
  }))
}

async function dispatch(id) {
  const item = await Notice.findOneAndUpdate(
    { _id: id, pending: true, retryAt: { $lte: new Date() } },
    { $inc: { attempts: 1 }, $set: { retryAt: new Date(Date.now() + 120000) } },
    { returnDocument: 'after' }).lean()
  if (!item) return
  try { await send(item) }
  catch (error) {
    warn(error)
    if (item.attempts < 4) return
  }
  await Notice.updateOne({ _id: id }, { pending: false })
}

async function enqueue(page, record, user, title, body, event, deadline, kind, recipient, digestDay) {
  if (!user) return
  kind ||= noticeKind({ page, title, deadline })
  recipient ||= await User.findOne({ _id: user, isActive: true }).select('role permissions notificationPreferences').lean()
  if (!recipient || !permissionFor(recipient, page) || !isEnabled(recipient, kind)) return
  const id = hash([page, record._id, user, event].join(':'))
  let result
  try{result = await Notice.updateOne({ _id: id }, { $setOnInsert: {
    user, page, entity: record._id, title, body: String(body).slice(0, 160), deadline, kind, ...(digestDay?{digestDay}:{}),
    pending: true, attempts: 0, retryAt: new Date(), createdAt: new Date(),
    expires: new Date(Date.now() + 30 * 86400000)
  } }, { upsert: true, timestamps: false })}catch(err){if(err.code===11000)return false;throw err}
  if (result.upsertedCount) dispatch(id).catch(warn)
  return Boolean(result.upsertedCount)
}

// Enqueue only after the business write succeeds. No network push is awaited.
async function entityEvent(modelName, record, previous) {
  const spec = entityKinds[modelName]
  if (!spec || !record || !record._id) return
  const changed = previous !== undefined
  if (changed && previous === record[spec.field]) return
  const kind = spec.page + (changed ? 'Status' : 'Created')
  const type = kinds[kind]
  const label = spec.page === 'invoices' ? 'شماره ' + record.invoiceNumber : record.title
  const body = changed ? label + ' · ' + (spec.labels[record[spec.field]] || String(record[spec.field])) : label
  const version = record.__v ?? new Date(record.updatedAt || Date.now()).getTime()
  const event = changed ? 'status:' + String(record[spec.field]) + ':' + version : 'created'
  const people = await User.find({ isActive: true }).select('_id role permissions notificationPreferences').lean()
  await Promise.all(people.filter(person => permissionFor(person, spec.page) && isEnabled(person, kind)).map(person =>
    enqueue(spec.page, record, person._id, type.title, body, event, undefined, kind, person)))
}

const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tehran', dateStyle: 'short' })
const day = date => calendar.format(date)
const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', hour: '2-digit', hourCycle: 'h23' })
async function reminders() {
  const now = Date.now()
  if (Number(hour.format(now)) < 9) return
  const today = day(new Date(now))
  const tomorrow = day(new Date(now + 86400000))
  const range = { $gte: new Date(now - 86400000), $lte: new Date(now + 2 * 86400000) }
  const tasks = Task.find({ isDone: false, dueDate: range }).select('assignedTo title dueDate').lean().cursor()
  for await (const task of tasks) {
    const due = day(task.dueDate)
    if (due !== today && due !== tomorrow) continue
    const title = due === today ? 'مهلت وظیفه امروز است' : 'مهلت وظیفه فرداست'
    await enqueue('tasks', task, task.assignedTo, title, task.title, 'due:' + due + ':' + today, task.dueDate)
  }
}

function start() {
  let running = false
  let nextScan = 0
  async function tick() {
    if (running) return
    running = true
    try {
      if (Date.now() >= nextScan) {
        await reminders()
        nextScan = Date.now() + 15 * 60000
      }
      const pending = await Notice.find({ pending: true, retryAt: { $lte: new Date() } }).select('_id').limit(50).lean()
      for (const item of pending) await dispatch(item._id)
    } catch (error) { warn(error) }
    finally { running = false }
  }
  tick()
  setInterval(tick, 60000).unref()
}

async function inbox(req, res) {
  const user = req.session.user.id
  const recipient = await preferenceUser(req)
  if (!recipient) return res.sendStatus(403)
  const pages = [...new Set([...Object.keys(models),...Object.keys(digestLinks).map(key=>kinds[key].page)])].filter(page => res.locals.access(page))
  const [tickets, records] = await Promise.all([
    pages.includes('tickets') ? Ticket.countDocuments({ status: 'open', ...(res.locals.manageAccounts ? {} : { assignedTo: user }) }) : 0,
    Notice.find({ user, page: { $in: pages } }).sort({ createdAt: -1 }).limit(60).lean()
  ])
  // Recheck the latest assignment and completion state in one query per type.
  const allowed = new Set(records.filter(item=>pages.includes(item.page)&&permissionFor(recipient,item.page)&&validDigest(item)).map(item=>item._id))
  await Promise.all(pages.map(async page => {
    const ids = records.filter(record => record.page === page && !record.digestDay).map(record => record.entity)
    if (!ids.length || !models[page]) return
    const query = { _id: { $in: ids } }
    if (assignedPage(page)) query.assignedTo = user
    const docs = await models[page].find(query).select('_id isDone dueDate').lean()
    for (const doc of docs) {
      for (const item of records) {
        if (item.digestDay || item.page !== page || !doc._id.equals(item.entity)) continue
        if (item.deadline && (doc.isDone || +doc.dueDate !== +item.deadline || day(item.deadline) < day(new Date()))) continue
        allowed.add(item._id)
      }
    }
  }))
  const items = records.filter(item => allowed.has(item._id) && isEnabled(recipient, noticeKind(item))).slice(0, 30).map(item => ({
    id: item._id, title: item.title, body: item.body, href: href(item), page: item.page, kind: noticeKind(item), at: item.createdAt
  }))
  res.json({ tickets, items })
}

module.exports = {
  install, start, inbox,
  logout: req => Device.deleteMany({ session: hash(req.sessionID) }),
  entity: (modelName, record, previous) => entityEvent(modelName, record, previous).catch(warn),
  invoice: record => entityEvent('Invoice', record).catch(warn),
  preferenceView, preferenceUpdate, noticeKind, isEnabled,
  digest: async(kind,recipient,date,body)=>{
    if(!Object.hasOwn(digestLinks,kind)||!recipient?._id||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false
    const spec=kinds[kind]
    return enqueue(spec.page,{_id:recipient._id},recipient._id,spec.title,body,'digest:'+kind+':'+date,undefined,kind,recipient,date)
  },
  task: task => enqueue('tasks', task, task.assignedTo, 'وظیفهٔ جدید', task.title, 'created').catch(warn),
  ticket: (ticket, title = 'تیکت جدید', event = 'created') =>
    enqueue('tickets', ticket, ticket.assignedTo, title, ticket.subject, event).catch(warn)
}
