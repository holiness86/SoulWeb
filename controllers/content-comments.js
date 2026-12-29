const { createHash, randomBytes, timingSafeEqual } = require('node:crypto')
const Comment = require('../models/content-comment.model')
const Blog = require('../models/blogPost.model')
const Portfolio = require('../models/portfolio.model')

const types = Object.freeze({
  blog: { model: Blog, visible: { status: 'published' }, label: 'مقاله' },
  portfolio: { model: Portfolio, visible: { isPublished: true }, label: 'نمونه کار' }
})
const states = ['pending', 'approved', 'rejected']
const pageSize = 12
function token(req, key = 'contentCommentCsrf') {
  if (!req.session[key]) req.session[key] = randomBytes(24).toString('base64url')
  return req.session[key]
}
function csrf(key = 'contentCommentCsrf') {
  return (req, res, next) => {
    const expected = req.session?.[key], actual = req.body?._csrf
    if (typeof expected !== 'string' || typeof actual !== 'string' ||
      Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) return res.status(403).send('اعتبار فرم پایان یافته است. صفحه را دوباره باز کنید.')
    next()
  }
}
function normalizeInput(body) {
  if (!body || typeof body.authorName !== 'string' || typeof body.text !== 'string' ||
      (body.website != null && body.website !== '')) return null
  const authorName = body.authorName.trim().normalize('NFC')
  const text = body.text.trim().normalize('NFC')
  // Only plain text. Escaping on rendering prevents injected markup from executing.
  const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
  if (authorName.length < 2 || authorName.length > 80 || /[\r\n\t]/.test(authorName) ||
      text.length < 5 || text.length > 1500 || controls.test(authorName) || controls.test(text) ||
      /https?:\/\/|www\./i.test(text) || /https?:\/\/|www\./i.test(authorName)) return null
  const fingerprint = createHash('sha256').update([authorName, text].map(s => s.replace(/\s+/g,' ').toLowerCase()).join('\0')).digest('hex')
  return { authorName, text, fingerprint }
}
const url = (kind, slug) => '/' + kind + '/' + encodeURIComponent(slug)
function pageNumber(value) {
  return typeof value === 'string' && /^\d{1,5}$/.test(value) ? Math.max(1, Number(value)) : 1
}
async function publicView(req, res, kind, target) {
  if (!req.session || req.method === 'HEAD') return null
  try {
    const match = { targetType: kind, targetId: target._id, status: 'approved' }
    const total = await Comment.countDocuments(match)
    const pages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(pageNumber(req.query?.commentsPage), pages)
    const comments = await Comment.find(match).select('authorName text createdAt').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean()
    const base = url(kind, target.slug)
    const saved = req.session.contentCommentFeedback
    const feedback = saved?.target === String(target._id) ? saved : null
    if (feedback) delete req.session.contentCommentFeedback
    // Session-bound form credentials and submission feedback must never be cached.
    res.set('Cache-Control', 'private, no-store')
    return { comments, total, page, pages, base, csrfToken: token(req), feedback }
  } catch (error) {
    console.warn('Content comments unavailable:', error.name)
    return { unavailable: true }
  }
}

async function targets(rows) {
  const links = new Map()
  await Promise.all(Object.entries(types).map(async ([kind, spec]) => {
    const ids = rows.filter(r => r.targetType === kind).map(r => r.targetId)
    if (!ids.length) return
    const docs = await spec.model.find({ _id: { $in: ids }, ...spec.visible }).select('title slug').lean()
    docs.forEach(doc => links.set(kind + ':' + doc._id, url(kind, doc.slug)))
  }))
  return rows.map(row => ({...row, targetUrl: links.get(row.targetType + ':' + row.targetId) || ''}))
}
module.exports = { Comment, types, states, pageNumber, normalizeInput, publicView, token, csrf, targets, url }
