const mongoose   = require('mongoose')
const path       = require('path')
const fs         = require('fs')
const multer     = require('multer')
const uploadStorage = require('../upload-storage')
const User      = require('../models/user.model')
const push = require('../push')
const Setting   = require('../models/setting.model')
const { randomUUID } = require('node:crypto')
const actions = require('../admin-actions')
const { requireAdminAuth, accessPages } = require('../middlewares/auth')
const app = require('express').Router()

//  ADMIN — SETTINGS
app.get('/sw-admin/settings' , requireAdminAuth , async (req, res) => {
  try {
    if (req.query.tab === 'team') return res.redirect('/sw-admin/team')
    const setting = (await Setting.findOne()) || (await Setting.create({}))
    const me = await User.findById(req.session.user.id).select('name email role').lean()
    if (res.locals.manageAccounts) req.session.accountToken ||= randomUUID()
    const accounts = res.locals.manageAccounts
      ? await User.find().select('name email role').sort({ name: 1, _id: 1 }).lean()
      : []
    res.render('admin/Settings', { setting, me, accounts, accessPages, accountToken: req.session.accountToken })
  } catch (err) {
    res.status(500).render('500')
  }
})

app.post('/sw-admin/settings/accounts', requireAdminAuth, async (req, res) => {
  const finish = (key, message) => res.redirect('/sw-admin/settings?tab=accounts&' + key + '=' + encodeURIComponent(message))
  const { name, email, password, permissions, token } = req.body
  if (!res.locals.manageAccounts || !token || token !== req.session.accountToken) return res.sendStatus(403)
  if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' ||
      password.length < 8 || Buffer.byteLength(password) > 72) return finish('error', 'نام، ایمیل و رمز عبور معتبر وارد کنید.')
  const grants = {}
  for (const page of Object.keys(accessPages)) {
    const level = permissions?.[page]
    if (level === 'edit' || level === 'view') grants[page] = level
  }
  if (!Object.keys(grants).length) return finish('error', 'برای حداقل یک صفحه دسترسی انتخاب کنید.')
  try {
    await User.create({ name, email, password, role: 'editor', permissions: grants })
    req.actionNotice = { message: 'حساب عضو تیم ساخته شد.' }
    return finish('success', 'حساب عضو تیم ساخته شد.')
  } catch (err) {
    return finish('error', err.code === 11000 ? 'این ایمیل قبلاً ثبت شده است.' : 'ساخت حساب انجام نشد.')
  }
})

app.post('/sw-admin/settings/accounts/:id/delete', requireAdminAuth, async (req, res) => {
  const token = req.body?.token
  if (!res.locals.manageAccounts || !token || token !== req.session.accountToken) return res.sendStatus(403)
  const finish = (key, message) => res.redirect('/sw-admin/settings?tab=accounts&' + key + '=' + encodeURIComponent(message))
  const id = req.params.id
  if (!mongoose.isObjectIdOrHexString(id)) return finish('error', 'شناسهٔ حساب نامعتبر است.')
  if (id.toLowerCase() === String(req.session.user.id)) return finish('error', 'حساب فعلی شما قابل حذف نیست.')
  try {
    const result = await User.deleteOne({ _id: id })
    if (!result.deletedCount) return finish('error', 'حساب پیدا نشد.')
    req.actionNotice = { message: 'حساب کاربری حذف شد.' }
    return finish('success', 'حساب کاربری حذف شد.')
  } catch (err) {
    return finish('error', 'حذف حساب انجام نشد.')
  }
})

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
      return bannerRedirect(res, 'error', 'آپلود انجام نشد؛ حداکثر ۱۰ تصویر JPG، PNG، WebP یا GIF و هر فایل تا ۵ مگابایت مجاز است.')
    }
    if (!files.length) return bannerRedirect(res, 'error', 'حداقل یک تصویر انتخاب کنید.')
    const page = req.body.page === undefined ? 'about' : req.body.page
    if (!bannerPages.includes(page)) {
      await removeBannerFiles(files)
      return bannerRedirect(res, 'error', 'صفحهٔ مقصد بنر نامعتبر است.')
    }
    try {
      const valid = await Promise.all(files.map(validBannerImage))
      if (valid.some(value => !value)) {
        await removeBannerFiles(files)
        return bannerRedirect(res, 'error', 'محتوای یکی از فایل‌ها با نوع تصویر مطابقت ندارد؛ هیچ بنری اضافه نشد.')
      }
      await Setting.findOneAndUpdate({}, {
        $push: { banners: { $each: files.map(file => ({ url: '/uploads/banners/' + file.filename, name: file.originalname, page })) } }
      }, { upsert: true, runValidators: true })
      return bannerRedirect(res, 'success', 'بنرها با موفقیت اضافه شدند.')
    } catch (error) {
      await removeBannerFiles(files)
      return bannerRedirect(res, 'error', 'ذخیره بنرها انجام نشد؛ دوباره تلاش کنید.')
    }
  })
})

app.post('/sw-admin/settings/banners/:id/page', requireAdminAuth, async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id) || !bannerPages.includes(req.body.page)) {
    return bannerRedirect(res, 'error', 'بنر یا صفحهٔ مقصد نامعتبر است.')
  }
  try {
    const setting = await Setting.findOneAndUpdate(
      { 'banners._id': req.params.id }, { $set: { 'banners.$.page': req.body.page } }, { runValidators: true }
    )
    return bannerRedirect(res, setting ? 'success' : 'error', setting ? 'صفحهٔ نمایش بنر ذخیره شد.' : 'بنر پیدا نشد.')
  } catch (err) {
    return bannerRedirect(res, 'error', 'ذخیره صفحهٔ نمایش بنر انجام نشد.')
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
    return bannerRedirect(res, 'error', 'حذف بنر انجام نشد؛ دوباره تلاش کنید.')
  }
})
// End site banner routes.

app.post('/sw-admin/settings/profile', requireAdminAuth, async (req, res) => {
  try {
    const { name, email } = req.body

    if (!name || !name.trim() || !email || !email.trim()) {
      return res.redirect('/sw-admin/settings?tab=account&error=نام و ایمیل الزامی است')
    }

    const user = await User.findById(req.session.user.id)
    if (!user) return res.redirect('/sw-admin/login')

    user.name = name.trim()
    user.email = email.trim().toLowerCase()
    await actions.save(req, user)

    // نام و ایمیل داخل session هم به‌روز شود
    req.session.user.name = user.name
    req.session.user.email = user.email

    res.redirect('/sw-admin/settings?tab=account&success=پروفایل با موفقیت به‌روزرسانی شد')
  } catch (err) {
    console.error('Profile update error:', err)

    if (err.code === 11000) {
      return res.redirect('/sw-admin/settings?tab=account&error=این ایمیل برای کاربر دیگری ثبت شده است')
    }

    res.redirect('/sw-admin/settings?tab=account&error=خطا در به‌روزرسانی پروفایل')
  }
})

app.post('/sw-admin/settings/password', requireAdminAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'اطلاعات ارسالی نامعتبر است' })
    }

    if (newPassword.length < 8 || Buffer.byteLength(newPassword) > 72) {
      return res.status(400).json({ success: false, message: 'رمز جدید باید دست‌کم ۸ نویسه و حداکثر ۷۲ بایت باشد' })
    }

    const user = await User.findById(req.session.user.id).select('+password')

    if (!user || !(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ success: false, message: 'رمز عبور فعلی اشتباه است' })
    }

    user.password = newPassword
    await user.save()
    req.actionNotice = { message: 'رمز عبور تغییر کرد.' }

    res.json({ success: true })
  } catch (err) {
    console.error('Password change error:', err)
    res.status(500).json({ success: false, message: 'خطا در تغییر رمز عبور' })
  }
})

app.post('/sw-admin/settings' , requireAdminAuth , async (req, res) => {
  try {
    const { siteName, siteUrl, email, phone, address, footerText, aboutIntro, aboutText,
            'social.instagram': instagram,
            'social.telegram' : telegram,
            'social.linkedin' : linkedin,
            'social.github'   : github,
            'seo.metaTitle'   : metaTitle,
            'seo.metaDescription': metaDescription,
            'seo.keywords': keywords } = req.body

    const fields = {
        siteName, siteUrl, email, phone, address, footerText, aboutIntro, aboutText,
        socialLinks: { instagram, telegram, linkedin, github },
        seo        : { metaTitle, metaDescription, keywords: String(keywords || '').split(/[,،]/).map(v => v.trim()).filter(Boolean) }
      }
    const setting = await Setting.findOne().select('_id').lean()
    if (setting) await actions.change(req, Setting, setting._id, fields)
    else await actions.create(req, Setting, fields)
    res.redirect('/sw-admin/settings')
  } catch (err) {
    res.status(500).render('500')
  }
})

module.exports = app
