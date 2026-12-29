const User      = require('../models/user.model')
const adminLocals = require('./admin')
const accessPages = {
  dashboard: 'داشبورد', projects: 'پروژه‌ها', tasks: 'وظایف', dailyreports:'گزارش روزانه اعضا', clients: 'مشتریان',
  prospects: 'مشتریان بالقوه',
  tickets: 'تیکت‌ها', invoices: 'فاکتورها', finance:'امور مالی', reports: 'گزارش‌ها', blog: 'وبلاگ',
  services: 'خدمات', media: 'کتابخانه رسانه', portfolio: 'نمونه‌کارها', packages: 'بسته‌ها',
  reviews: 'نظرات', team: 'اعضای تیم', settings: 'تنظیمات'
}

const personalTabs = new Set(['account', 'profile', 'appearance', 'notifications', 'security'])

function wantsJson(req) {
  return req.originalUrl.split('?')[0].toLowerCase().startsWith('/sw-admin/api/') ||
    /application\/json/i.test(req.get('Accept') || '') || req.is('json') || req.xhr
}
function loginRequired(req, res) {
  return wantsJson(req)
    ? res.status(401).json({ success: false, message: 'نشست شما پایان یافته است. دوباره وارد شوید.' })
    : res.redirect('/sw-admin/login')
}

async function requireAdminAuth(req, res, next) {
  if (!req.session || !req.session.user) return loginRequired(req, res)
  const user = await User.findOne({ _id: req.session.user.id, isActive: true }).select('role permissions accessVersion').lean()
  if (!user || (user.accessVersion || 0) !== (req.session.user.accessVersion || 0)) {
    delete req.session.user
    return loginRequired(req, res)
  }
  const owner = user.role === 'admin'
  req.session.user.role = user.role
  const access = page => permissionFor(user, page)
  res.locals.access = access
  res.locals.manageAccounts = owner
  res.locals.accountRole = user.role
  const path = req.originalUrl.split('?')[0].toLowerCase().replace(/^\/sw-admin(?=\/|$)/, '').replace(/\/+$/, '')
  const section = path.split('/')[1] || 'dashboard'
  let page = section
  if (section === 'api') page = path === '/api/notifications' ? 'notifications' : path.startsWith('/api/media') ? 'media' : ''
  if (/^\/clients\/[a-f0-9]{24}\/projects$/.test(path) && access('invoices')) page = 'invoices'
  if (section === 'blog-form') page = 'blog'
  if (section === 'service-categories' || section === 'categories') {
    const categoryType = req.body?.type ?? 'service'
    page = categoryType==='portfolio'?'portfolio':categoryType==='blog'?'blog':
      categoryType==='project'?'projects':categoryType==='service'?(access('projects')==='edit'?'projects':'services'):''
  }
  const write = !['GET', 'HEAD'].includes(req.method) || section === 'blog-form' || path.endsWith('/edit') ||
    /^\/(team\/(new|[^/]+\/edit)|services\/new|portfolio\/form)$/.test(path)
  req.permissionPage = page
  // Personal account settings do not grant permission to edit website settings.
  const personal = (path === '/settings' && !write &&
    (req.query.tab === undefined || personalTabs.has(req.query.tab))) ||
    (req.method === 'POST' && ['/settings/profile', '/settings/password'].includes(path))
  if (personal) {
    res.locals.readOnly = false
    return adminLocals(req, res, next)
  }
  if (path === '/api/search' && !write) return next() // Search checks each resource permission.
  if (page === 'notifications' && !write) return next()
  if (section === 'actions') return next() // The receipt identifies the page for undo.
  if (!owner && (/^\/settings\/accounts(?:\/|$)/.test(path) || !Object.hasOwn(accessPages, page) ||
      !access(page) || (write && access(page) !== 'edit'))) {
    if (!path && !write) {
      const first = Object.keys(accessPages).find(key => access(key))
      if (first) return res.redirect('/sw-admin/' + first)
    }
    return wantsJson(req) ? res.status(403).json({ success: false, message: 'به این بخش دسترسی ندارید.' }) : res.status(403).send('به این بخش دسترسی ندارید.')
  }
  res.locals.readOnly = access(page) === 'view'
  return adminLocals(req, res, next)
}
function permissionFor(user, page) {
  if (!Object.hasOwn(accessPages, page)) return
  if (user.role === 'admin') return 'edit'
  if(page==='dailyreports')return user.permissions?.dailyreports || (permissionFor(user,'tasks')?'edit':undefined)
  if (user.role === 'accountant') return user.permissions?.[page] || ({ dashboard: 'view', invoices: 'edit', finance:'edit' })[page]
  if (user.role !== 'editor') return
  // Preserve legacy editors created before per-page permissions existed.
  if (!user.permissions) return ['team', 'prospects', 'finance'].includes(page) ? undefined : 'edit'
  return user.permissions[page]
}

module.exports = { accessPages, requireAdminAuth, permissionFor }
