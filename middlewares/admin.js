const Ticket = require('../models/Ticket.model')

module.exports = async function adminLocals(req, res, next) {
  const name = String(req.session.user.name || 'مدیر').trim()
  res.locals.adminUser = {
    name,
    role: res.locals.manageAccounts ? 'مدیر کل سیستم' : 'عضو تیم',
    initials: name.split(/\s+/).slice(0, 2).map(word => word[0]).join('')
  }
  let count = 0
  if (req.method === 'GET' && res.locals.access('tickets') && !req.originalUrl.startsWith('/sw-admin/api/')) {
    try {
      count = await Ticket.countDocuments({ status: 'open' })
    } catch (error) {
      console.warn('Ticket badge unavailable', error.name)
    }
  }
  res.locals.ticketBadge = res.locals.notifCount = count
  next()
}
