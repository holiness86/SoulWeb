const path = require('node:path')
const fs = require('node:fs')
const multer = require('multer')

module.exports = function registerBanners(app, { Setting, uploadStorage, requireAdminAuth }) {
  // Site banners: uploads are appended atomically; each banner can be removed separately.
  const bannerDirectory = uploadStorage.directory('banners')
  const bannerPages = ['about', 'home', 'services', 'contact']
  const bannerTypes = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }
  const bannerUpload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => fs.mkdir(bannerDirectory, { recursive: true }, err => cb(err, bannerDirectory)),
      filename: (req, file, cb) => cb(null, require('node:crypto').randomUUID() + bannerTypes[file.mimetype])
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 1, fieldSize: 100 },
    fileFilter: (req, file, cb) => cb(bannerTypes[file.mimetype] ? null : new Error('INVALID_IMAGE'), !!bannerTypes[file.mimetype])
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

  async function validBannerImage(file) {
    const handle = await fs.promises.open(file.path, 'r')
    try {
      const header = Buffer.alloc(12)
      const { bytesRead } = await handle.read(header, 0, 12, 0)
      if (bytesRead < 12) return false
      if (file.mimetype === 'image/png') return header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      if (file.mimetype === 'image/jpeg') return header[0] === 255 && header[1] === 216 && header[2] === 255
      if (file.mimetype === 'image/gif') return ['GIF87a', 'GIF89a'].includes(header.toString('ascii', 0, 6))
      return file.mimetype === 'image/webp' && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
    } finally { await handle.close() }
  }

  app.post('/sw-admin/settings/banners', requireAdminAuth, (req, res) => {
    bannerUpload(req, res, async err => {
      const files = req.files || []
      if (err) {
        await removeBannerFiles(files)
        return bannerRedirect(res, 'error', 'بارگذاری نشد. هر بار حداکثر ۱۰ تصویر JPG، PNG، WebP یا GIF با حجم حداکثر ۵ مگابایت برای هر تصویر انتخاب کنید.')
      }
      if (!files.length) return bannerRedirect(res, 'error', 'دست‌کم یک تصویر انتخاب کنید.')
      const page = req.body.page === undefined ? 'about' : req.body.page
      if (!bannerPages.includes(page)) {
        await removeBannerFiles(files)
        return bannerRedirect(res, 'error', 'صفحهٔ بنر را انتخاب کنید.')
      }
      try {
        const valid = await Promise.all(files.map(validBannerImage))
        if (valid.some(value => !value)) {
          await removeBannerFiles(files)
          return bannerRedirect(res, 'error', 'قالب یکی از تصویرها با محتوای فایل یکسان نیست. هیچ بنری اضافه نشد.')
        }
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
        await removeBannerFiles([{ path: path.join(bannerDirectory, path.basename(banner.url)) }])
      }
      return bannerRedirect(res, 'success', 'بنر حذف شد.')
    } catch (err) {
      return bannerRedirect(res, 'error', 'بنر حذف نشد. دوباره تلاش کنید.')
    }
  })
}
