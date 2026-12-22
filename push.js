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
  entity: mongoose.Schema.Types.ObjectId, title: String, body: String,
  deadline: Date, pending: Boolean, retryAt: Date, attempts: Number,
  expires: { type: Date, expires: 0 }
}, { timestamps: true })
schema.index({ user: 1, createdAt: -1 })
schema.index({ pending: 1, retryAt: 1 })
const Notice = mongoose.model('AdminNotice', schema)
const Task = require('./models/task.model')
const Ticket = require('./models/Ticket.model')
const Invoice = require('./models/invoice.model')
const models = { tasks: Task, invoices: Invoice, tickets: Ticket }
const warn = error => console.warn('Panel notifications:', error.name, error.code || '')

function href(item) {
  return '/sw-admin/' + item.page + '#' + item.entity
}

async function current(item) {
  const match = { _id: item.entity }
  if (item.page !== 'invoices') match.assignedTo = item.user
  if (item.deadline) {
    match.isDone = false
    match.dueDate = item.deadline
    if (day(item.deadline) < day(new Date())) return false
  }
  return models[item.page].exists(match)
}

async function send(item) {
  const [recipient, valid] = await Promise.all([
    User.findOne({ _id: item.user, isActive: true }).select('role permissions accessVersion').lean(),
    current(item)
  ])
  if (!valid || !recipient || !permissionFor(recipient, item.page) ||
      (item.page === 'invoices' && recipient.role !== 'accountant')) return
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

async function enqueue(page, record, user, title, body, event, deadline) {
  if (!user) return
  const id = hash([page, record._id, user, event].join(':'))
  const result = await Notice.updateOne({ _id: id }, { $setOnInsert: {
    user, page, entity: record._id, title, body: String(body).slice(0, 100), deadline,
    pending: true, attempts: 0, retryAt: new Date(), createdAt: new Date(),
    expires: new Date(Date.now() + 30 * 86400000)
  } }, { upsert: true, timestamps: false })
  if (result.upsertedCount) dispatch(id).catch(warn)
}

async function invoice(record) {
  const people = await User.find({ role: 'accountant', isActive: true }).select('_id').lean()
  await Promise.all(people.map(person => enqueue('invoices', record, person._id,
    'فاکتور جدید', 'شماره ' + record.invoiceNumber, 'created')))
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
  const pages = Object.keys(models).filter(page => res.locals.access(page) &&
    (page !== 'invoices' || res.locals.accountRole === 'accountant'))
  const [tickets, records] = await Promise.all([
    pages.includes('tickets') ? Ticket.countDocuments({ status: 'open', ...(res.locals.manageAccounts ? {} : { assignedTo: user }) }) : 0,
    Notice.find({ user, page: { $in: pages } }).sort({ createdAt: -1 }).limit(12).lean()
  ])
  // Recheck the latest assignment and completion state in one query per type.
  const allowed = new Set()
  await Promise.all(pages.map(async page => {
    const ids = records.filter(record => record.page === page).map(record => record.entity)
    if (!ids.length) return
    const query = { _id: { $in: ids } }
    if (page !== 'invoices') query.assignedTo = user
    const docs = await models[page].find(query).select('_id isDone dueDate').lean()
    for (const doc of docs) {
      for (const item of records) {
        if (item.page !== page || !doc._id.equals(item.entity)) continue
        if (item.deadline && (doc.isDone || +doc.dueDate !== +item.deadline || day(item.deadline) < day(new Date()))) continue
        allowed.add(item._id)
      }
    }
  }))
  const items = records.filter(item => allowed.has(item._id)).slice(0, 6).map(item => ({
    id: item._id, title: item.title, body: item.body, href: href(item), page: item.page, at: item.createdAt
  }))
  res.json({ tickets, items })
}

module.exports = {
  install, start, inbox,
  logout: req => Device.deleteMany({ session: hash(req.sessionID) }),
  invoice: record => invoice(record).catch(warn),
  task: task => enqueue('tasks', task, task.assignedTo, 'وظیفهٔ جدید', task.title, 'created').catch(warn),
  ticket: (ticket, title = 'تیکت جدید', event = 'created') =>
    enqueue('tickets', ticket, ticket.assignedTo, title, ticket.subject, event).catch(warn)
}
