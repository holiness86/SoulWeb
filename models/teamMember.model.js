const mongoose = require('mongoose')
const icons = require('../public/assets/css/icons-1.13.1/font/bootstrap-icons.json')

function webUrl(value) {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return false
  try { return Boolean(new URL(value).hostname) } catch { return false }
}

function safeImage(value) {
  if (typeof value !== 'string') return ''
  // User.avatar also accepts bare base64. Keep the stored source and normalize it for <img>.
  const signatures = { iVBORw0KGgo: 'png', '/9j/': 'jpeg', R0lGOD: 'gif' }
  for (const [prefix, type] of Object.entries(signatures)) {
    if (value.startsWith(prefix) && /^[a-z\d+/]+=*$/i.test(value)) return 'data:image/' + type + ';base64,' + value
  }
  if (value.startsWith('UklGR') && Buffer.from(value.slice(0, 16), 'base64').toString('ascii', 8, 12) === 'WEBP'
      && /^[a-z\d+/]+=*$/i.test(value)) return 'data:image/webp;base64,' + value
  if (/^\/(?!\/)[^\s\\]*$/.test(value) || webUrl(value)) return value
  return /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/]+=*$/i.test(value) ? value : ''
}

function contactHref(value) {
  if (webUrl(value)) return value
  const email = value.replace(/^mailto:/i, '')
  if (/^[^\s:@?#&]+@[^\s:@?#&]+\.[^\s:@?#&]+$/.test(email)) return 'mailto:' + email
  const phone = value.replace(/^tel:/i, '')
  if (/^\+?[\d۰-۹٠-٩][\d۰-۹٠-٩ .()-]{2,}$/.test(phone)) return 'tel:' + phone.replace(/[ .()-]/g, '')
  return ''
}

const field = (max, required = false) => ({ type: String, trim: true, maxlength: max, required })
const contact = new mongoose.Schema({
  title: field(100, true),
  icon: { ...field(80, true), validate: value => Object.hasOwn(icons, value) },
  value: { ...field(2048, true), validate: value => !/^[a-z][a-z\d+.\-]*:/i.test(value) || Boolean(contactHref(value)) }
}, { _id: false })

const schema = new mongoose.Schema({
  slug: { type: String, unique: true, sparse: true },
  aliases: [String],
  name: field(200, true),
  image: { type: String, default: '' },
  avatarIcon: { type: String, default: 'person-fill' },
  position: field(200, true),
  bio: field(2000),
  skills: { type: [field(100, true)], validate: list => list.length <= 20 },
  contacts: { type: [contact], validate: list => list.length <= 20 },
  order: { type: Number, default: 0, min: 0, max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger },
  published: { type: Boolean, default: true },
  legacyKey: { type: String, unique: true, sparse: true },
  account: {
    email: String,
    role: String,
    isActive: Boolean,
    joinedAt: Date
  },
  removed: Boolean
}, { timestamps: true })

schema.statics.safeImage = safeImage
schema.statics.contactHref = contactHref
schema.statics.ordered = function (filter = {}) {
  return this.find({ ...filter, removed: { $ne: true } }).sort({ order: 1, _id: 1 })
}

module.exports = mongoose.model('TeamMember', schema)
