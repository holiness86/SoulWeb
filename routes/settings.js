const mongoose   = require('mongoose')
const uploadStorage = require('../upload-storage')
const User      = require('../models/user.model')
const Setting   = require('../models/setting.model')
const { presentSettings } = require('../controllers/brand-copy')
const { randomUUID } = require('node:crypto')
const actions = require('../admin-actions')
const { requireAdminAuth, accessPages, permissionFor } = require('../middlewares/auth')
const app = require('express').Router()

//  ADMIN — SETTINGS
app.get('/sw-admin/settings' , requireAdminAuth , async (req, res) => {
  try {
    if (req.query.tab === 'team') return res.redirect('/sw-admin/team')
    const tab = req.query.tab === 'profile' ? 'account' : req.query.tab
    const allowed = ['account', 'appearance', 'notifications', 'security', 'general', 'about', 'seo', 'site']
    if (res.locals.manageAccounts) allowed.push('accounts')
    const settingsTab = allowed.includes(tab) ? tab : 'account'
    const cms = ['general', 'about', 'seo', 'site'].includes(settingsTab)
    const setting = cms ? ((await Setting.findOne()) || new Setting()).toObject() : null
    const me = await User.findById(req.session.user.id).select('name email role').lean()
    if (res.locals.manageAccounts) req.session.accountToken ||= randomUUID()
    const accounts = res.locals.manageAccounts
      ? await User.find().select('name email role permissions isActive').sort({ name: 1, _id: 1 }).lean()
      : []
    res.render('admin/Settings', { setting: presentSettings(setting || {}), me, accounts, accessPages, permissionFor, accountToken: req.session.accountToken, settingsTab })
  } catch (err) {
    res.status(500).render('500')
  }
})

app.post(['/sw-admin/settings/accounts', '/sw-admin/settings/accounts/:id/update', '/sw-admin/settings/accounts/:id/access'], requireAdminAuth, async (req, res) => {
  const finish = (key, message) => res.redirect('/sw-admin/settings?tab=accounts&' + key + '=' + encodeURIComponent(message))
  const { name, email, password = '', permissions, token, role = 'editor', state = 'active' } = req.body || {}
  if (!res.locals.manageAccounts || !token || token !== req.session.accountToken) return res.sendStatus(403)
  const id = req.params.id
  const accessOnly = /\/access\/?$/i.test(req.path)
  if (id && (!mongoose.isObjectIdOrHexString(id) || id.toLowerCase() === String(req.session.user.id))) {
    return finish('error', 'نمی‌توانید دسترسی حساب خودتان را تغییر دهید.')
  }
  if (!['admin', 'editor', 'accountant'].includes(role) || !['active', 'disabled'].includes(state)) {
    return finish('error', 'نقش و وضعیت حساب را بررسی کنید.')
  }
  if (!accessOnly && (typeof name !== 'string' || !name.trim() || typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' ||
      ((!id || password) && password.length < 8) || Buffer.byteLength(password) > 72)) {
    return finish('error', 'نام، ایمیل و رمز عبور معتبر وارد کنید.')
  }
  const grants = {}
  for (const page of Object.keys(accessPages)) {
    const level = permissions?.[page]
    if (level === 'edit' || level === 'view') grants[page] = level
  }
  if (role === 'accountant') {
    grants.dashboard ||= 'view'
    grants.invoices ||= 'edit'
  }
  if (role === 'editor' && !Object.keys(grants).length) return finish('error', 'برای دست‌کم یک صفحه دسترسی تعیین کنید.')
  try {
    const account = id ? await User.findById(id) : new User()
    if (!account) return finish('error', 'حساب پیدا نشد.')
    account.set({ role, permissions: role === 'admin' ? undefined : grants })
    if (!accessOnly) {
      account.set({ name, email, isActive: state === 'active' })
      if (password) account.password = password
    }
    if (id) account.$inc('accessVersion', 1)
    await account.save()
    const message = id ? 'تغییرات ذخیره شد. عضو باید دوباره وارد شود.' : 'حساب عضو تیم ایجاد شد.'
    req.actionNotice = { message }
    return finish('success', message)
  } catch (err) {
    return finish('error', err.code === 11000 ? 'این ایمیل قبلاً ثبت شده است.' : 'حساب ذخیره نشد.')
  }
})

app.post('/sw-admin/settings/accounts/:id/delete', requireAdminAuth, async (req, res) => {
  const token = req.body?.token
  if (!res.locals.manageAccounts || !token || token !== req.session.accountToken) return res.sendStatus(403)
  const finish = (key, message) => res.redirect('/sw-admin/settings?tab=accounts&' + key + '=' + encodeURIComponent(message))
  const id = req.params.id
  if (!mongoose.isObjectIdOrHexString(id)) return finish('error', 'شناسهٔ حساب نامعتبر است.')
  if (id.toLowerCase() === String(req.session.user.id)) return finish('error', 'نمی‌توانید حساب خودتان را حذف کنید.')
  try {
    const result = await User.deleteOne({ _id: id })
    if (!result.deletedCount) return finish('error', 'حساب پیدا نشد.')
    req.actionNotice = { message: 'حساب کاربری حذف شد.' }
    return finish('success', 'حساب کاربری حذف شد.')
  } catch (err) {
    return finish('error', 'حساب حذف نشد.')
  }
})

require('./banners')(app, { Setting, uploadStorage, requireAdminAuth })

app.post('/sw-admin/settings/profile', requireAdminAuth, async (req, res) => {
  try {
    const { name, email } = req.body || {}

    if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.redirect('/sw-admin/settings?tab=account&error=نام و ایمیل را وارد کنید')
    }

    const user = await User.findById(req.session.user.id)
    if (!user) return res.redirect('/sw-admin/login')

    user.name = name.trim()
    user.email = email.trim().toLowerCase()
    await actions.save(req, user)
    if (res.locals.access('settings') !== 'edit' && req.actionNotice) delete req.actionNotice.undo

    // نام و ایمیل داخل session هم به‌روز شود
    req.session.user.name = user.name
    req.session.user.email = user.email

    res.redirect('/sw-admin/settings?tab=account&success=نمایه به‌روز شد')
  } catch (err) {
    console.error('Profile update error:', err)

    if (err.code === 11000) {
      return res.redirect('/sw-admin/settings?tab=account&error=این ایمیل برای کاربر دیگری ثبت شده است')
    }

    res.redirect('/sw-admin/settings?tab=account&error=تغییرات نمایه ذخیره نشد')
  }
})

app.post('/sw-admin/settings/password', requireAdminAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {}

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'اطلاعات فرم را بررسی کنید' })
    }

    if (newPassword.length < 8 || Buffer.byteLength(newPassword) > 72) {
      return res.status(400).json({ success: false, message: 'رمز جدید باید دست‌کم ۸ نویسه و حداکثر ۷۲ بایت باشد' })
    }

    const user = await User.findById(req.session.user.id).select('+password')

    if (!user || !(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ success: false, message: 'رمز عبور فعلی درست نیست' })
    }

    user.password = newPassword
    await user.save()
    req.actionNotice = { message: 'رمز عبور تغییر کرد.' }

    res.json({ success: true })
  } catch (err) {
    console.error('Password change error:', err)
    res.status(500).json({ success: false, message: 'رمز عبور تغییر نکرد' })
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

    const section = req.body.settingsSection
    const groups = {
      general: { siteName, siteUrl, email, phone, address, socialLinks: { instagram, telegram, linkedin, github } },
      about: { footerText, aboutIntro, aboutText },
      seo: { seo: { metaTitle, metaDescription, keywords: String(keywords || '').split(/[,،]/).map(v => v.trim()).filter(Boolean) } }
    }
    // Old clients that submit the full form still work. New independent forms must not erase other sections.
    const valid = {
      general: [siteName, siteUrl, email, phone, address, instagram, telegram, linkedin, github],
      about: [footerText, aboutIntro, aboutText],
      seo: [metaTitle, metaDescription, keywords]
    }
    if (section !== undefined && (typeof section !== 'string' || !Object.hasOwn(groups, section) ||
        !valid[section].every(value => typeof value === 'string') ||
        (section === 'general' && !siteName.trim()))) {
      return res.status(400).send('اطلاعات این بخش را کامل وارد کنید.')
    }
    const fields = section === undefined ? { ...groups.general, ...groups.about, ...groups.seo } : groups[section]
    const setting = await Setting.findOne().select('_id').lean()
    if (setting) await actions.change(req, Setting, setting._id, fields)
    else await actions.create(req, Setting, fields)
    res.redirect('/sw-admin/settings?tab=' + (section || 'general'))
  } catch (err) {
    res.status(500).render('500')
  }
})

module.exports = app
