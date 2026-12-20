const mongoose   = require('mongoose')
const fs         = require('fs')
const Ticket    = require('../models/Ticket.model')
const Media     = require('../models/media.model')
const mediaLibrary = require('../media-library')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const app = require('express').Router()

app.get('/sw-admin/media', requireAdminAuth, async (req, res) => {
  try {
    const items = await Media.find().sort({ createdAt: -1 }).lean()
    res.render('admin/Media', { items })
  } catch (err) {
    console.error('Media page error:', err)
    res.status(500).render('500')
  }
})

app.get('/sw-admin/api/media', requireAdminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await Media.find().sort({ createdAt: -1 }).lean())
})

app.post('/sw-admin/api/media', requireAdminAuth, mediaLibrary.parseUpload, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'فایل تصویر انتخاب نشده یا نوع فایل پشتیبانی نمی‌شود' })
    const item = await actions.create(req, Media, {
      url: `/uploads/media/${req.file.filename}`,
      filename: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      alt: String(req.body.alt || '').trim(),
      description: String(req.body.description || '').trim()
    })
    res.status(201).json(item)
  } catch (err) {
    if (req.file) await fs.promises.unlink(req.file.path).catch(() => {})
    console.error('Media upload error:', err)
    res.status(500).json({ message: 'خطا در ذخیره تصویر' })
  }
})

app.patch('/sw-admin/api/media/:id', requireAdminAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'شناسه نامعتبر است' })
    const item = await actions.change(req, Media, req.params.id, {
      alt: String(req.body.alt || '').trim(),
      description: String(req.body.description || '').trim()
    }, { returnDocument: 'after', runValidators: true })
    if (!item) return res.status(404).json({ message: 'رسانه پیدا نشد' })
    res.json(item)
  } catch (err) {
    console.error('Media update error:', err)
    res.status(500).json({ message: 'خطا در ذخیره توضیحات رسانه' })
  }
})

app.get('/sw-admin/api/notifications', requireAdminAuth, async (req, res) => {
    try {
        const [tickets, latest] = await Promise.all([
            Ticket.countDocuments({ status: 'open' }),

            Ticket.find({ status: 'open' })
                .sort({ createdAt: -1 })
                .limit(6)
                .lean()
        ]);

        res.json({
            tickets,
            items: latest.map(t => ({
                id: t._id,
                title: t.subject || 'تیکت جدید',
                body: t.requesterName
                    ? `از طرف ${t.requesterName}`
                    : '',
                href: '/sw-admin/tickets',
                at: t.createdAt
            }))
        });

    } catch (err) {
        console.error('Notifications API error:', err);

        res.status(500).json({
            tickets: 0,
            items: []
        });
    }
});

app.post('/sw-admin/media/:id/delete', requireAdminAuth, async (req, res) => {
  if (await actions.used({ model: 'Media', key: req.params.id })) {
    return res.status(409).render('admin/action-error', { error: 'تصویر در حال استفاده است یا از رسانه‌های اصلی سایت است.' })
  }
  // Keep the underlying file for undo and existing public URLs.
  await actions.remove(req, Media, req.params.id)
  res.redirect(303, '/sw-admin/media')
})

module.exports = app
