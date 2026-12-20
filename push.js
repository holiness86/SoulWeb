const mongoose = require('mongoose')
const webpush = require('web-push')
const { createHash, ECDH } = require('node:crypto')
const User = require('./models/user.model')

const Device = mongoose.model('PushDevice', new mongoose.Schema({
  _id: String, endpoint: String, keys: { auth: String, p256dh: String },
  portfolio: Boolean, user: mongoose.Schema.Types.ObjectId, session: String, ticketUntil: Date,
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
async function hasAccess(id) {
  if (!id) return false
  const user = await User.findOne({ _id: id, isActive: true }).select('role permissions').lean()
  return Boolean(user && (user.role === 'admin' || !user.permissions || user.permissions.tickets))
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
  app.get('/api/push/key', async (req, res) => {
    res.set('Cache-Control', 'no-store').json({ publicKey: (await keys()).publicKey })
  })
  app.post('/api/push', async (req, res) => {
    if (!req.is('application/json') || req.get('X-Push') !== '1' ||
        (req.get('Sec-Fetch-Site') && req.get('Sec-Fetch-Site') !== 'same-origin')) return res.sendStatus(403)
    const { topic, enabled, subscription } = req.body || {}
    const device = parseSubscription(subscription)
    if (!device || !['tickets', 'portfolio'].includes(topic)) return res.sendStatus(400)
    const id = req.session.user?.id
    if (topic === 'tickets' && !await hasAccess(id)) return res.sendStatus(403)
    const session = hash(req.sessionID)
    const ticketUntil = req.session.cookie.expires
    const filter = { _id: device._id, 'keys.auth': device.keys.auth, 'keys.p256dh': device.keys.p256dh }
    let record
    if (typeof enabled === 'boolean') {
      const fields = topic === 'portfolio' ? { portfolio: enabled } :
        { user: enabled ? id : null, session: enabled ? session : null, ticketUntil: enabled ? ticketUntil : null }
      try {
        record = await Device.findOneAndUpdate(filter, {
          $set: { ...fields, endpoint: device.endpoint, expires: new Date(Date.now() + 180 * 86400000) }
        }, { upsert: enabled, returnDocument: 'after' }).lean()
      } catch (error) {
        if (error.code === 11000) return res.sendStatus(409)
        throw error
      }
      if (record && !record.user && !record.portfolio) await Device.deleteOne({ ...filter, user: null, portfolio: { $ne: true } })
    } else {
      record = await Device.findOne(filter).lean()
      if (record && record.expires < new Date(Date.now() + 150 * 86400000)) {
        await Device.updateOne(filter, { expires: new Date(Date.now() + 180 * 86400000) })
      }
    }
    res.json({
      enabled: topic === 'portfolio' ? !!record?.portfolio :
        record?.session === session && String(record.user) === String(id) && record.ticketUntil > new Date(),
      subscribed: Boolean(record?.portfolio || (record?.user && record.ticketUntil > new Date()))
    })
  })
}

async function deliver(tickets, title) {
  const vapidDetails = { subject: subject(), ...(await keys()) }
  const payload = JSON.stringify(tickets ?
    { title: 'تیکت جدید', body: 'پیام تازه‌ای در پنل سُل وب دارید.', url: '/sw-admin/tickets' } :
    { title: 'نمونه‌کار جدید سُل وب', body: title.slice(0, 120), url: '/#portfolio' })
  const filter = tickets ? { user: { $ne: null }, ticketUntil: { $gt: new Date() } } : { portfolio: true }
  await Device.find({ ...filter, expires: { $gt: new Date() } }).lean().cursor().eachAsync(async device => {
    if (tickets && !await hasAccess(device.user)) return
    try {
      await webpush.sendNotification(device, payload, { vapidDetails, TTL: 3600, timeout: 10000 })
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) await Device.deleteOne({ _id: device._id, updatedAt: device.updatedAt })
      else console.warn('Push delivery failed', error.statusCode || error.code)
    }
  }, { parallel: 8 })
}
module.exports = {
  install,
  logout: req => Device.updateMany({ session: hash(req.sessionID) }, { $unset: { user: 1, session: 1, ticketUntil: 1 } }),
  notify: title => deliver(title === undefined, title).catch(error => console.warn('Push error', error.name))
}
