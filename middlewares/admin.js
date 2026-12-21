const Ticket = require('../models/Ticket.model')

module.exports = async function adminLocals(req, res, next) {
  const name = String(req.session.user.name || 'مدیر').trim()
  res.locals.adminUser = {
    name, id: req.session.user.id,
    role: res.locals.manageAccounts ? 'مدیر کل سیستم' : res.locals.accountRole === 'accountant' ? 'حسابدار' : 'عضو تیم',
    initials: name.split(/\s+/).slice(0, 2).map(word => word[0]).join('')
  }
  let count = 0
  if (req.method === 'GET' && req.get('X-Panel-View') !== 'insights' && res.locals.access('tickets') && !req.originalUrl.startsWith('/sw-admin/api/')) {
    try {
      count = await Ticket.countDocuments({ status: 'open', ...(res.locals.manageAccounts ? {} : { assignedTo: req.session.user.id }) })
    } catch (error) {
      console.warn('Ticket badge unavailable', error.name)
    }
  }
  res.locals.ticketBadge = count
  res.locals.notifCount = 0
  next()
}
