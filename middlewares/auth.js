const path       = require('path')
const session    = require('express-session');
const User      = require('../models/user.model')
const actions = require('../admin-actions')
const accessPages = {
  dashboard: 'داشبورد', projects: 'پروژه‌ها', tasks: 'وظایف', clients: 'مشتریان',
  prospects: 'مشتریان آینده', tickets: 'تیکت‌ها', invoices: 'فاکتورها', reports: 'گزارش‌ها', blog: 'وبلاگ',
  media: 'کتابخانه رسانه', portfolio: 'نمونه‌کارها', packages: 'پکیج‌ها',
  reviews: 'نظرات', team: 'اعضای تیم', settings: 'تنظیمات'
}

async function requireAdminAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.redirect('/sw-admin/login');
  }
  const user = await User.findOne({ _id: req.session.user.id, isActive: true }).select('role permissions').lean()
  if (!user) {
    delete req.session.user
    return res.redirect('/sw-admin/login')
  }
  const owner = user.role === 'admin'
  req.session.user.role = user.role
  if (res.locals.adminUser) res.locals.adminUser.role = user.role
  const access = page => owner ? 'edit' : user.permissions?.[page] ||
    (!user.permissions && !['team', 'prospects'].includes(page) ? 'edit' : page === 'tasks' ? 'view' : undefined)
  res.locals.access = access
  res.locals.manageAccounts = owner
  const path = req.originalUrl.split('?')[0].toLowerCase().replace(/^\/sw-admin(?=\/|$)/, '').replace(/\/+$/, '')
  const section = path.split('/')[1] || 'dashboard'
  let page = section
  if (section === 'api') page = path === '/api/notifications' ? 'tickets' : path.startsWith('/api/media') ? 'media' : ''
  if (section === 'blog-form' || section === 'categories') page = 'blog'
  if (section === 'service-categories') page = access('projects') === 'edit' ? 'projects' : 'portfolio'
  const write = !['GET', 'HEAD'].includes(req.method) || section === 'blog-form' || path.endsWith('/edit') ||
    /^\/(team\/(new|[^/]+\/edit)|portfolio\/form)$/.test(path)
  req.permissionPage = page
  const taskToggle = req.method === 'POST' && /^\/tasks\/[a-f\d]{24}\/toggle$/i.test(path)
  if (section === 'actions') return next() // The receipt identifies the page for undo.
  if (!owner && (/^\/settings\/accounts(?:\/|$)/.test(path) || !Object.hasOwn(accessPages, page) ||
      !access(page) || (write && !taskToggle && access(page) !== 'edit'))) {
    if (!path && !write) {
      const first = Object.keys(accessPages).find(key => access(key))
      if (first) return res.redirect('/sw-admin/' + first)
    }
    return res.status(403).send('شما به این بخش دسترسی ندارید.')
  }
  if (!access('tickets')) res.locals.ticketBadge = res.locals.notifCount = 0
  res.locals.readOnly = access(page) === 'view'
  next();
}
module.exports = { accessPages, requireAdminAuth }
