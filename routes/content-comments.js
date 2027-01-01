const router = require('express').Router()
const mongoose = require('mongoose')
const { requireAdminAuth } = require('../middlewares/auth')
const { throttle } = require('../middlewares/security')
const { Comment, types, states, normalizeInput, pageNumber, token, csrf, targets, url } = require('../controllers/content-comments')
const Activity = require('../models/activity.model')
const submitRate = throttle({ limit: 6, windowMs: 10 * 60 * 1000 })
const admin = '/sw-admin/reviews/comments'

for (const [kind, spec] of Object.entries(types)) {
  router.post('/' + kind + '/:slug/comments', submitRate, csrf(), async (req, res) => {
    const target = await spec.model.findOne({ ...spec.visible, slug: req.params.slug }).select('title slug').lean()
    if (!target) return res.status(404).send('این محتوا در دسترس نیست.')
    const respond = (message, success) => {
      req.session.contentCommentFeedback = { target: String(target._id), message, success }
      return res.redirect(303, url(kind, target.slug) + '#comments')
    }
    const input = normalizeInput(req.body)
    if (!input) return respond('نام و متن دیدگاه را بررسی کنید. درج لینک در دیدگاه مجاز نیست.', false)
    const privacyConsent = require('../controllers/public-consent').receipt(req.body, 'comment')
    if (!privacyConsent) return respond('برای ارسال دیدگاه، رضایت ثبت و انتشار را تأیید کنید.', false)
    const match = { targetType: kind, targetId: target._id, fingerprint: input.fingerprint }
    let comment
    try {
      // Atomic upsert, plus unique index, prevents duplicate submissions/reloads.
      const result = await Comment.findOneAndUpdate(match, { $setOnInsert: {
        ...match, ...input, privacyConsent, targetTitle: String(target.title).slice(0, 300),
        status: 'pending', createdAt: new Date(), updatedAt: new Date()
      } }, { upsert: true, returnDocument: 'after', includeResultMetadata: true, runValidators: true, timestamps: false })
      if (result.lastErrorObject?.updatedExisting) return respond('این دیدگاه قبلا دریافت شده است.', true)
      comment = result.value
    } catch (error) {
      if (error.code === 11000) return respond('این دیدگاه قبلا دریافت شده است.', true)
      console.warn('Content comment submission failed:', error.name)
      return respond('ثبت دیدگاه انجام نشد. دوباره تلاش کنید.', false)
    }
    if (comment) {
      await Activity.create({ type: 'review_added', title: 'دیدگاه جدید برای ' + spec.label + ' «' + target.title + '»', icon: 'bi-chat-dots-fill', colorVariant: 'accent', relatedModel: 'ContentComment', relatedId: comment._id }).catch(error => console.warn('Comment activity failed:', error.name))
      try { await require('../push').comment?.(comment) } catch (error) { console.warn('Comment notification failed:', error.name) }
    }
    return respond('از مشارکت شما متشکریم. دیدگاه پس از بررسی نمایش داده می شود.', true)
  })
}

router.get(admin, requireAdminAuth, async (req, res) => {
  const status = states.includes(req.query.status) ? req.query.status : 'all'
  const type = typeof req.query.type === 'string' && Object.hasOwn(types, req.query.type) ? req.query.type : 'all'
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : ''
  const selected = typeof req.query.comment === 'string' && mongoose.isObjectIdOrHexString(req.query.comment) ? req.query.comment : ''
  const filter = { ...(selected ? { _id:selected } : {}), ...(status !== 'all' ? {status} : {}), ...(type !== 'all' ? {targetType:type} : {}) }
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    filter.$or = ['targetTitle', 'authorName', 'text'].map(field => ({ [field]: pattern }))
  }
  const [total, pending, approved, rejected] = await Promise.all([
    Comment.countDocuments(filter), ...states.map(status => Comment.countDocuments({ status }))
  ])
  const size = 20, pages = Math.max(1, Math.ceil(total / size)), page = Math.min(pageNumber(req.query.page), pages)
  const rows = await Comment.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean()
  const directoryUrl = n => admin + '?' + new URLSearchParams({ status, type, q:query, page:String(n) }).toString()
  res.render('admin/ContentComments', { rows: await targets(rows), total, page, pages, status, type, query, directoryUrl,
    counts: { pending, approved, rejected }, selected, csrfToken: token(req,'adminCommentCsrf'), feedback: req.flash('content-comment-admin') })
})

router.post(admin + '/:id/status', requireAdminAuth, csrf('adminCommentCsrf'), async (req, res) => {
  const { status, current } = req.body || {}
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !states.includes(status) || !states.includes(current) || status === current) return res.status(400).send('وضعیت یا شناسه نامعتبر است.')
  const updated = await Comment.findOneAndUpdate({ _id:req.params.id, status:current }, {
    $set: { status, moderatedAt: new Date(), moderatedBy: req.session.user.id }
  }, { runValidators:true, returnDocument:'after' })
  req.flash('content-comment-admin', updated ? 'وضعیت دیدگاه ذخیره شد.' : 'دیدگاه تغییر کرده است. وضعیت فعلی را بررسی کنید.')
  res.redirect(303, admin + '?comment=' + req.params.id + '#comment-' + req.params.id)
})
router.post(admin + '/:id/delete', requireAdminAuth, csrf('adminCommentCsrf'), async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).send('شناسه نامعتبر است.')
  // Approved comments must be hidden first to avoid one-click destruction.
  const result = await Comment.deleteOne({ _id: req.params.id, status:'rejected' })
  req.flash('content-comment-admin', result.deletedCount ? 'دیدگاه حذف شد.' : 'برای حذف، ابتدا دیدگاه را رد کنید.')
  res.redirect(303, admin)
})

module.exports = router
