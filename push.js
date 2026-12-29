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
const subject = () => process.env.VAPID_SUBJECT || 'https://soulweb.ir'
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
  state: String, image: String,
  deadline: Date, digestDay: String, pending: Boolean, retryAt: Date, attempts: Number,
  deliveredDevices: {type:[String],default:undefined},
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
  portfolio: require('./models/portfolio.model'), clients: require('./models/client.model'),
  prospects: require('./models/prospect.model') }
// The content-comment model is registered by the public/admin comment routes.
const modelFor = page => page === 'reviews' ? mongoose.models.ContentComment : models[page]
const kinds = Object.freeze({
  projectsCreated: { page: 'projects', title: 'پروژه جدید', icon: 'kanban', tone: 'info' },
  projectsStatus: { page: 'projects', title: 'تغییر وضعیت پروژه', icon: 'arrow-repeat', tone: 'info' },
  blogCreated: { page: 'blog', title: 'مقاله جدید', icon: 'file-earmark-text', tone: 'info' },
  blogStatus: { page: 'blog', title: 'تغییر وضعیت مقاله', icon: 'journal-check', tone: 'info' },
  portfolioCreated: { page: 'portfolio', title: 'نمونه کار جدید', icon: 'collection', tone: 'info' },
  portfolioStatus: { page: 'portfolio', title: 'تغییر وضعیت نمونه کار', icon: 'images', tone: 'info' },
  invoicesCreated: { page: 'invoices', title: 'فاکتور جدید', icon: 'receipt', tone: 'info' },
  invoicesStatus: { page: 'invoices', title: 'تغییر وضعیت فاکتور', icon: 'receipt-cutoff', tone: 'info' },
  tasksCreated: { page: 'tasks', title: 'وظیفه جدید', icon: 'clipboard-plus', tone: 'info' },
  tasksStatus: { page: 'tasks', title: 'تغییر وضعیت وظیفه', icon: 'list-check', tone: 'info' },
  tasksDue: { page: 'tasks', title: 'یادآوری مهلت وظیفه', icon: 'clock-history', tone: 'warning' },
  ticketsCreated: { page: 'tickets', title: 'تیکت جدید', icon: 'ticket-detailed', tone: 'info' },
  ticketsAssigned: { page: 'tickets', title: 'واگذاری تیکت', icon: 'person-check', tone: 'info' },
  ticketsReply: { page: 'tickets', title: 'پاسخ تیکت', icon: 'chat-left-text', tone: 'info' },
  ticketsStatus: { page: 'tickets', title: 'تغییر وضعیت تیکت', icon: 'arrow-repeat', tone: 'info' },
  clientsCreated: { page: 'clients', title: 'مشتری جدید', icon: 'person-plus', tone: 'info' },
  clientsStatus: { page: 'clients', title: 'تغییر وضعیت مشتری', icon: 'person-check', tone: 'info' },
  prospectsCreated: { page: 'prospects', title: 'مشتری بالقوه جدید', icon: 'person-plus', tone: 'info' },
  prospectsStatus: { page: 'prospects', title: 'تغییر مرحله فروش', icon: 'funnel', tone: 'info' },
  commentsCreated: { page: 'reviews', title: 'نظر جدید برای بررسی', icon: 'chat-dots', tone: 'warning' },
  operationsTasks:{page:'tasks',title:'جمع بندی وظایف معوق',icon:'clipboard-data',tone:'warning'},
  operationsTickets:{page:'tickets',title:'جمع بندی تیکت های نیازمند رسیدگی',icon:'ticket-detailed',tone:'warning'},
  operationsProjects:{page:'projects',title:'جمع بندی موعد پروژه ها',icon:'calendar-event',tone:'warning'},
  operationsCrm:{page:'prospects',title:'یادآوری پیگیری CRM',icon:'telephone',tone:'warning'},
  operationsInvoices:{page:'invoices',title:'یادآوری فاکتورهای معوق',icon:'receipt',tone:'warning'},
  operationsReports:{page:'dailyreports',title:'یادآوری گزارش روزانه',icon:'journal-text',tone:'warning'}
})
const entityKinds = {
  Project: { page: 'projects', field: 'status', labels: { active: 'در حال انجام', review: 'در حال بررسی', done: 'انجام شده', hold: 'متوقف', cancelled: 'لغو شده' } },
  BlogPost: { page: 'blog', field: 'status', labels: { draft: 'پیش نویس', published: 'منتشر شده', archived: 'بایگانی شده' } },
  Portfolio: { page: 'portfolio', field: 'isPublished', labels: { true: 'منتشر شده', false: 'پیش نویس' } },
  Invoice: { page: 'invoices', field: 'status', labels: { draft: 'پیش نویس', sent: 'ارسال شده', paid: 'پرداخت شده', overdue: 'معوق', cancelled: 'لغو شده' } },
  Client: { page: 'clients', field: 'isActive', labels: { true: 'فعال', false: 'غیرفعال' } },
  Prospect: { page: 'prospects', field: 'stage', labels: {} }
}
const pageIcon = Object.freeze({projects:'kanban',blog:'journal-text',portfolio:'collection',invoices:'receipt',
  tasks:'list-check',tickets:'ticket-detailed',clients:'people',prospects:'funnel',reviews:'chat-dots',dailyreports:'clipboard-data'})
function safeImage(path) {
  // Never send arbitrary remote images, data URLs, credentials or user-controlled navigation.
  return typeof path === 'string' && /^\/(?:uploads|assets)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp|gif|avif)$/i.test(path) && !path.includes('..') ? path : undefined
}
function noticeVisual(item) {
  const spec = kinds[item.kind] || kinds[noticeKind(item)] || {}
  let icon = spec.icon || pageIcon[item.page] || 'bell', tone = spec.tone || 'info'
  if (['done','paid','published','closed','توافق شد'].includes(item.state) || (item.state === 'true' && ['portfolio','clients'].includes(item.page))) {
    icon = 'check2-circle'; tone = 'success'
  } else if (['overdue','cancelled','عدم همکاری'].includes(item.state)) {
    icon = 'exclamation-circle'; tone = 'error'
  } else if (['hold','review','نیاز به پیگیری','pending'].includes(item.state)) {
    icon = 'clock-history'; tone = 'warning'
  }
  return { icon, tone, ...(safeImage(item.image) ? {image:safeImage(item.image)} : {}) }
}
function noticeKind(item) {
  if (Object.hasOwn(kinds, item.kind) && kinds[item.kind].page === item.page) return item.kind
  if (item.page === 'tasks') return item.deadline ? 'tasksDue' : 'tasksCreated'
  if (item.page === 'tickets') return /واگذار/.test(item.title) ? 'ticketsAssigned' : /پاسخ/.test(item.title) ? 'ticketsReply' : 'ticketsCreated'
  if (item.page === 'reviews') return 'commentsCreated'
  if (/تغییر وضعیت/.test(item.title || '')) return item.page + 'Status'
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
const recipientScope = (item, recipient) => assignedPage(item.page) && recipient.role !== 'admin' ? { assignedTo: item.user } : {}
const warn = error => console.warn('Panel notifications:', error.name, error.code || '')

const digestLinks={operationsTasks:'/sw-admin/tasks',operationsTickets:'/sw-admin/tickets',operationsProjects:'/sw-admin/projects',operationsCrm:'/sw-admin/prospects?follow=due',operationsInvoices:'/sw-admin/invoices',operationsReports:'/sw-admin/dailyreports'}
const validDigest=item=>Boolean(item.digestDay===day(new Date())&&Object.hasOwn(digestLinks,item.kind)&&kinds[item.kind].page===item.page)
function href(item) {
  if(item.digestDay&&Object.hasOwn(digestLinks,item.kind))return digestLinks[item.kind]
  if (item.page === 'reviews') return '/sw-admin/reviews/comments?comment=' + item.entity + '#comment-' + item.entity
  if (['clients','prospects'].includes(item.page)) return '/sw-admin/' + item.page + '/' + item.entity
  return '/sw-admin/' + item.page + '#' + item.entity
}

async function current(item, recipient) {
  if(item.digestDay)return validDigest(item)
  const model = modelFor(item.page)
  if (!model || !recipient) return false
  const match = { _id: item.entity, ...recipientScope(item, recipient) }
  if (item.page === 'reviews') match.status = 'pending'
  if (item.deadline) {
    match.isDone = false
    match.dueDate = item.deadline
    if (day(item.deadline) < day(new Date())) return false
  }
  return model.exists(match)
}

async function send(item) {
  const recipient = await User.findOne({ _id: item.user, isActive: true }).select('role permissions accessVersion notificationPreferences').lean()
  if (!recipient || !permissionFor(recipient, item.page) || !isEnabled(recipient, noticeKind(item)) ||
      !await current(item, recipient)) return
  const now = new Date()
  const devices = await Device.find({ user: item.user, ticketUntil: { $gt: now }, expires: { $gt: now } }).lean()
  if (!devices.length) return
  const vapidDetails = { subject: subject(), ...(await keys()) }
  const visual = noticeVisual(item)
  const payload = JSON.stringify({ title: item.title, body: item.body, url: href(item), tag: item._id,
    icon: '/sw-admin/notice-icons/' + (Object.hasOwn(pageIcon,item.page) ? item.page : 'default') + '.png',
    ...(visual.image ? {image: visual.image} : {}) })
  await Promise.all(devices.map(async device => {
    if ((recipient.accessVersion || 0) !== (device.accessVersion || 0) || item.deliveredDevices?.includes(device._id)) return
    try {
      await webpush.sendNotification(device, payload, { vapidDetails, TTL: 3600, timeout: 10000 })
      await Notice.updateOne({_id:item._id},{$addToSet:{deliveredDevices:device._id}})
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

async function enqueue(page, record, user, title, body, event, deadline, kind, recipient, digestDay, visual = {}) {
  if (!user) return
  kind ||= noticeKind({ page, title, deadline })
  recipient ||= await User.findOne({ _id: user, isActive: true }).select('role permissions notificationPreferences').lean()
  if (!recipient || !permissionFor(recipient, page) || !isEnabled(recipient, kind)) return
  const id = hash([page, record._id, user, event].join(':'))
  let result
  try{result = await Notice.updateOne({ _id: id }, { $setOnInsert: {
    user, page, entity: record._id, title, body: String(body || '').slice(0, 160), deadline, kind, ...(digestDay?{digestDay}:{}),
    ...(visual.state !== undefined ? {state:String(visual.state)} : {}), ...(safeImage(visual.image) ? {image:safeImage(visual.image)} : {}),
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
  const label = spec.page === 'invoices' ? 'شماره ' + record.invoiceNumber :
    spec.page === 'clients' ? record.name : spec.page === 'prospects' ? [record.firstName,record.lastName].filter(Boolean).join(' ') : record.title
  const body = changed ? label + ' · ' + (spec.labels[record[spec.field]] || String(record[spec.field])) : label
  const version = eventVersion(record)
  const event = changed ? 'status:' + String(record[spec.field]) + ':' + version : 'created'
  // Only public covers are used as notification previews (including lock screens).
  const image = (spec.page === 'blog' && record.status === 'published') ||
    (spec.page === 'portfolio' && record.isPublished) ? safeImage(record.coverImage) : undefined
  await fanout(spec.page, record, type.title, body, event, kind, { ...changed && {state:record[spec.field]}, image })
}
async function fanout(page, record, title, body, event, kind, visual, options={}) {
  if (!record?._id) return false
  let filter = { isActive: true }
  if (assignedPage(page)) {
    const assignee = record.assignedTo ? [{_id:record.assignedTo}] : []
    filter = {...filter,$or:[...assignee,...(!options.assignedOnly?[{role:'admin'}]:[])]}
    if (!filter.$or.length) return false
  }
  const people = await User.find(filter).select('_id role permissions notificationPreferences').lean()
  // Keep the scope check here too; callers/tests may supply a broader result.
  const allowed = people.filter(person => permissionFor(person,page) && isEnabled(person,kind) &&
    (!assignedPage(page) || (!options.assignedOnly && person.role === 'admin') || String(record.assignedTo) === String(person._id)) &&
    String(person._id) !== String(options.exclude || ''))
  await Promise.all(allowed.map(person=>enqueue(page,record,person._id,title,body,event,undefined,kind,person,undefined,visual)))
}
function ticketNotice(ticket, title, event, exclude) {
  const kind = noticeKind({page:'tickets',title})
  if (kind === 'ticketsCreated' && event === 'created') {
    if (ticket.source === 'contact_form') title = 'درخواست جدید مشاوره'
    if (ticket.source === 'client_portal') title = 'تیکت جدید پرتال مشتری'
  }
  // Owners also receive new inbound tickets and customer replies; assignments are personal.
  const assignedOnly = kind === 'ticketsAssigned'
  return fanout('tickets',ticket,title,ticket.subject,event,kind,{}, {assignedOnly,exclude})
}
function eventVersion(record) {
  const ts = +new Date(record.updatedAt || 0)
  return [record.__v ?? 0, Number.isFinite(ts) ? ts : 0].join(':')
}
function taskState(task) {return task.isDone ? 'done' : task.workState || 'todo'}
async function taskStatus(task, previous) {
  const state = taskState(task)
  if (previous === state) return
  const label = {done:'انجام شده',doing:'در حال انجام',todo:'در انتظار انجام'}[state] || state
  await fanout('tasks',task,kinds.tasksStatus.title,task.title+' · '+label,'status:'+state+':'+eventVersion(task), 'tasksStatus',{state})
}
async function ticketStatus(ticket, previous) {
  if (previous === ticket.status) return
  const label = {open:'باز',pending:'در حال بررسی',closed:'بسته'}[ticket.status] || ticket.status
  await fanout('tickets',ticket,kinds.ticketsStatus.title,ticket.subject+' · '+label,'status:'+ticket.status+':'+eventVersion(ticket), 'ticketsStatus',{state:ticket.status})
}
async function commentCreated(comment) {
  if (comment?.status !== 'pending') return
  const title = comment.targetType === 'portfolio' ? 'نظر جدید روی نمونه کار' : 'نظر جدید روی مقاله'
  await fanout('reviews',comment,title,comment.targetTitle || 'در انتظار بررسی','created','commentsCreated',{})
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
  const pages = [...new Set([...Object.keys(models),'reviews',...Object.keys(digestLinks).map(key=>kinds[key].page)])].filter(page => res.locals.access(page))
  const enabledKinds=Object.keys(kinds).filter(kind=>pages.includes(kinds[kind].page)&&isEnabled(recipient,kind))
  const [tickets, records] = await Promise.all([
    pages.includes('tickets') ? Ticket.countDocuments({ status: 'open', ...(res.locals.manageAccounts ? {} : { assignedTo: user }) }) : 0,
    Notice.find({ user, page: { $in: pages }, $and:[
      {$or:[{kind:{$in:enabledKinds}},{kind:null}]},
      {$or:[{digestDay:day(new Date())},{digestDay:null}]}
    ] }).sort({ createdAt: -1 }).limit(120).lean()
  ])
  // Recheck the latest assignment and completion state in one query per type.
  const allowed = new Set(records.filter(item=>pages.includes(item.page)&&permissionFor(recipient,item.page)&&validDigest(item)).map(item=>item._id))
  await Promise.all(pages.map(async page => {
    const ids = records.filter(record => record.page === page && !record.digestDay).map(record => record.entity)
    const model=modelFor(page)
    if (!ids.length || !model) return
    const query = { _id: { $in: ids }, ...recipientScope({page,user},recipient) }
    if (page === 'reviews') query.status='pending'
    const docs = await model.find(query).select('_id isDone dueDate').lean()
    for (const doc of docs) {
      for (const item of records) {
        if (item.digestDay || item.page !== page || !doc._id.equals(item.entity)) continue
        if (item.deadline && (doc.isDone || +doc.dueDate !== +item.deadline || day(item.deadline) < day(new Date()))) continue
        allowed.add(item._id)
      }
    }
  }))
  const items = records.filter(item => allowed.has(item._id) && permissionFor(recipient,item.page) && isEnabled(recipient, noticeKind(item))).slice(0, 30).map(item => ({
    id: item._id, title: item.title, body: item.body, href: href(item), page: item.page, kind: noticeKind(item), at: item.createdAt, ...noticeVisual(item)
  }))
  res.json({ tickets, items })
}

module.exports = {
  install, start, inbox,
  logout: req => Device.deleteMany({ session: hash(req.sessionID) }),
  entity: (modelName, record, previous) => entityEvent(modelName, record, previous).catch(warn),
  invoice: record => entityEvent('Invoice', record).catch(warn),
  preferenceView, preferenceUpdate, noticeKind, isEnabled, noticeVisual, safeImage, href, taskState,
  digest: async(kind,recipient,date,body)=>{
    if(!Object.hasOwn(digestLinks,kind)||!recipient?._id||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false
    const spec=kinds[kind]
    return enqueue(spec.page,{_id:recipient._id},recipient._id,spec.title,body,'digest:'+kind+':'+date,undefined,kind,recipient,date)
  },
  task: task => fanout('tasks',task,'وظیفه جدید',task.title,'created','tasksCreated',{}).catch(warn),
  ticket: (ticket, title = 'تیکت جدید', event = 'created', exclude) => ticketNotice(ticket,title,event,exclude).catch(warn),
  taskStatus: (task,previous) => taskStatus(task,previous).catch(warn),
  ticketStatus: (ticket,previous) => ticketStatus(ticket,previous).catch(warn),
  comment: comment => commentCreated(comment).catch(warn)
}
