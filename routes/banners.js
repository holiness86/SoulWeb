const path = require('node:path')
const fs = require('node:fs')
const images = require('../image-service')
const multer = require('multer')

module.exports = function registerBanners(app, { Setting, uploadStorage, requireAdminAuth }) {
  // Site banners: uploads are appended atomically; each banner can be removed separately.
  const bannerDirectory = uploadStorage.directory('banners')
  const bannerPages = ['about', 'home', 'services', 'contact']
  const bannerUpload = multer({
    storage: images.storage(bannerDirectory, 'banners', 5),
    defParamCharset: 'utf8',
    limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 1, fieldSize: 100 },
    fileFilter: (req, file, cb) => cb(images.raster.split(',').includes(file.mimetype) ? null : Error('INVALID_IMAGE'), true)
  }).array('banners', 10)

  function bannerRedirect(res, type, message) {
    return res.redirect('/sw-admin/settings?tab=site&' + type + '=' + encodeURIComponent(message))
  }

  async function removeBannerFiles(files) {
    await Promise.all(files.map(async file => {
      try { await fs.promises.unlink(file.path) }
      catch (err) { if (err.code !== 'ENOENT') console.error('Banner file cleanup failed:', err.code) }
    }))
  }

  app.post('/sw-admin/settings/banners', requireAdminAuth, (req, res) => {
    bannerUpload(req, res, async err => {
      const files = req.files || []
      if (err) {
        return bannerRedirect(res, 'error', 'بارگذاری نشد. هر بار حداکثر ۱۰ تصویر JPG، PNG، BMP، AVIF، TIFF، WebP یا GIF با حجم حداکثر ۵ مگابایت برای هر تصویر انتخاب کنید.')
      }
      if (!files.length) return bannerRedirect(res, 'error', 'دست‌کم یک تصویر انتخاب کنید.')
      const page = req.body.page === undefined ? 'about' : req.body.page
      if (!bannerPages.includes(page)) {
        await removeBannerFiles(files)
        return bannerRedirect(res, 'error', 'صفحهٔ بنر را انتخاب کنید.')
      }
      try {
        await Setting.findOneAndUpdate({}, {
          $push: { banners: { $each: files.map(file => ({ url: '/uploads/banners/' + file.filename, name: file.originalname, page })) } }
        }, { upsert: true, runValidators: true })
        return bannerRedirect(res, 'success', 'بنرها اضافه شدند.')
      } catch (error) {
        await removeBannerFiles(files)
        return bannerRedirect(res, 'error', 'بنرها ذخیره نشدند. دوباره تلاش کنید.')
      }
    })
  })

  app.post('/sw-admin/settings/banners/:id/page', requireAdminAuth, async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id) || !bannerPages.includes(req.body.page)) {
      return bannerRedirect(res, 'error', 'بنر و صفحهٔ انتخابی را بررسی کنید.')
    }
    try {
      const setting = await Setting.findOneAndUpdate(
        { 'banners._id': req.params.id }, { $set: { 'banners.$.page': req.body.page } }, { runValidators: true }
      )
      return bannerRedirect(res, setting ? 'success' : 'error', setting ? 'صفحهٔ نمایش بنر ذخیره شد.' : 'بنر پیدا نشد.')
    } catch (err) {
      return bannerRedirect(res, 'error', 'صفحهٔ بنر ذخیره نشد.')
    }
  })

  app.post('/sw-admin/settings/banners/:id/delete', requireAdminAuth, async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return bannerRedirect(res, 'error', 'بنر نامعتبر است.')
    try {
      const previous = await Setting.findOneAndUpdate(
        { 'banners._id': req.params.id }, { $pull: { banners: { _id: req.params.id } } }, { returnDocument: 'before' }
      )
      const banner = previous && previous.banners.find(item => String(item._id) === req.params.id)
      if (!banner) return bannerRedirect(res, 'error', 'بنر پیدا نشد یا قبلاً حذف شده است.')
      if (/^\/uploads\/banners\/[a-f\d-]+\.(jpg|png|webp|gif)$/.test(banner.url)) {
        if (Setting.db && await require('../image-references').referenced(Setting.db.db, banner.url)) return bannerRedirect(res, 'success', 'بنر حذف شد.')
        await removeBannerFiles([{ path: path.join(bannerDirectory, path.basename(banner.url)) }])
      }
      return bannerRedirect(res, 'success', 'بنر حذف شد.')
    } catch (err) {
      return bannerRedirect(res, 'error', 'بنر حذف نشد. دوباره تلاش کنید.')
    }
  })
}
