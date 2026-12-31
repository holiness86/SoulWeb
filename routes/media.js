const mongoose   = require('mongoose')
const fs         = require('fs')
const path = require('node:path')
const Media     = require('../models/media.model')
const mediaLibrary = require('../media-library')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const app = require('express').Router()

app.get('/sw-admin/media', requireAdminAuth, async (req, res) => {
  try {
    res.render('admin/Media', { count: await Media.countDocuments() })
  } catch (err) {
    console.error('Media page error:', err)
    res.status(500).render('500')
  }
})

app.get('/sw-admin/api/media', requireAdminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const sort = { createdAt: -1, _id: -1 }
  const kind = req.query.kind
  const typeFilter = kind === 'all' ? {} : { mimeType: kind === 'video' ? 'video/mp4' : { $ne: 'video/mp4' } }
  if (!req.query.page) return res.json(await Media.find(typeFilter).sort(sort).lean())
  const term = String(req.query.q || '').trim().slice(0, 100)
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  const fields = ['originalName', 'filename', 'title', 'alt', 'caption', 'description']
  const filter = term ? { ...typeFilter, $or: fields.map(field => ({ [field]: pattern })) } : typeFilter
  const limit = 18
  const total = await Media.countDocuments(filter)
  const pages = Math.max(1, Math.ceil(total / limit))
  const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1))
  const items = await Media.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean()
  res.json({ items, page, pages, total })
})

// Storage keys and published URLs are immutable. Renaming changes the library/download name.
function metadata(body, originalName) {
  const values = {}
  function invalid(message) { throw Object.assign(new Error(message), { metadataError: true }) }
  for (const [field, max] of Object.entries({ title: 180, caption: 300, alt: 200, description: 500 })) {
    if (!Object.hasOwn(body, field)) continue
    if (typeof body[field] !== 'string' || body[field].trim().length > max) invalid('طول و قالب اطلاعات تصویر را بررسی کنید.')
    values[field] = body[field].trim()
  }
  const name = body.originalName ?? body.filename
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 255 ||
        /[\\/:*?"<>|\u0000-\u001f]/.test(name) || /^\.+$/.test(name.trim())) invalid('نام فایل معتبر نیست.')
    const extension = path.extname(originalName)
    const inputExt = path.extname(name.trim())
    if (inputExt && inputExt.toLowerCase() !== extension.toLowerCase()) invalid('پسوند فایل را تغییر ندهید.')
    values.originalName = name.trim() + (inputExt ? '' : extension)
    if (values.originalName.length > 255) invalid('نام کوتاه‌تری برای فایل انتخاب کنید.')
  }
  return values
}

app.post('/sw-admin/api/media', requireAdminAuth, mediaLibrary.parseUpload, async (req, res) => {
  let saved = false
  try {
    if (!req.file) return res.status(400).json({ message: req.query.field === 'blogVideo' ? 'فایل MP4 معتبر انتخاب کنید.' : 'تصویری با یکی از قالب‌های مجاز انتخاب کنید' })
    const item = await actions.create(req, Media, {
      url: `/uploads/media/${req.file.filename}`,
      filename: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      ...metadata(req.body, req.file.originalname)
    })
    saved = true
    if (req.file.mimetype === 'video/mp4' && req.actionNotice) req.actionNotice.message = 'ویدیو بارگذاری شد.'
    res.status(201).json(item)
  } catch (err) {
    if (req.file && !saved) await fs.promises.unlink(req.file.path).catch(() => {})
    if (err.metadataError) return res.status(400).json({ message: err.message })
    console.error('Media upload error:', err)
    res.status(500).json({ message: 'رسانه ذخیره نشد' })
  }
})

app.patch('/sw-admin/api/media/:id', requireAdminAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'شناسه نامعتبر است' })
    const current = await Media.findById(req.params.id).select('originalName filename updatedAt').lean()
    if (!current) return res.status(404).json({ message: 'تصویر پیدا نشد' })
    const body = req.body || {}
    if (body.updatedAt && +new Date(body.updatedAt) !== +current.updatedAt) {
      return res.status(409).json({ message: 'این تصویر تغییر کرده است. کتابخانه را دوباره باز کنید.' })
    }
    const fields = metadata(body, current.originalName || current.filename)
    if (!Object.keys(fields).length) return res.status(400).json({ message: 'تغییری برای ذخیره وجود ندارد.' })
    const item = await actions.change(req, Media, req.params.id, fields)
    if (!item) return res.status(404).json({ message: 'تصویر پیدا نشد' })
    res.json(item)
  } catch (err) {
    if (err.metadataError) return res.status(400).json({ message: err.message })
    console.error('Media update error:', err)
    res.status(500).json({ message: 'توضیحات تصویر ذخیره نشد' })
  }
})

app.get('/sw-admin/api/notifications', requireAdminAuth, require('../push').inbox)

app.post('/sw-admin/media/:id/delete', requireAdminAuth, async (req, res) => {
  if (await actions.used({ model: 'Media', key: req.params.id })) {
    return res.status(409).render('admin/action-error', { error: 'این رسانه در حال استفاده است یا از رسانه‌های اصلی سایت است.' })
  }
  // Keep the underlying file for undo and existing public URLs.
  await actions.remove(req, Media, req.params.id)
  res.redirect(303, '/sw-admin/media')
})

module.exports = app
