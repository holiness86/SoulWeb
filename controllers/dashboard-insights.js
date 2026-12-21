const { Types } = require('mongoose')
const { accessPages } = require('../middlewares/auth')
const timezone = 'Asia/Tehran'
const dateKey = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' })
const weekday = new Intl.DateTimeFormat('fa-IR', { timeZone: timezone, weekday: 'short' })
const flag = (field, yes, no) => ({ $cond: ['$' + field, yes, no] })
const areas = {
  tasks: [require('../models/task.model'), 'title', flag('isDone', 'done', 'open')],
  tickets: [require('../models/Ticket.model'), 'subject'],
  invoices: [require('../models/invoice.model'), 'invoiceNumber'],
  projects: [require('../models/project.model'), 'title'],
  clients: [require('../models/client.model'), 'name', flag('isActive', 'active', 'inactive')],
  blog: [require('../models/blogPost.model'), 'title'],
  portfolio: [require('../models/portfolio.model'), 'title', flag('isPublished', 'published', 'draft')],
  reviews: [require('../models/review.model'), 'text', flag('isApproved', 'approved', 'pending')],
  packages: [require('../models/package.model'), 'name', flag('isActive', 'active', 'inactive')],
  media: [require('../models/media.model'), 'filename', '$mimeType'],
  team: [require('../models/teamMember.model'), 'name', flag('published', 'published', 'draft')]
}
const labels = {
  done: 'انجام‌شده', open: 'باز', pending: 'در انتظار', closed: 'بسته', draft: 'پیش‌نویس',
  sent: 'ارسال‌شده', overdue: 'معوق', paid: 'پرداخت‌شده', cancelled: 'لغوشده',
  active: 'فعال', inactive: 'غیرفعال', review: 'در بررسی', hold: 'متوقف', published: 'منتشرشده',
  archived: 'بایگانی', approved: 'تأییدشده'
}

module.exports = async function insights(req, res) {
  const { access, manageAccounts, accountRole } = res.locals
  const pages = Object.keys(areas).filter(key => access(key))
  const page = pages.includes(req.query.focus) ? req.query.focus :
    accountRole === 'accountant' ? 'invoices' : pages[0]
  if (!page) return null
  const [Model, field, status = '$status'] = areas[page]
  const scope = page === 'team' ? { removed: { $ne: true } } : {}
  if (!manageAccounts && ['tasks', 'tickets'].includes(page)) {
    scope.assignedTo = new Types.ObjectId(req.session.user.id)
  }
  const now = Date.now()
  const dates = Array.from({ length: 7 }, (_, i) => new Date(now - (6 - i) * 86400000))
  const today = dateKey.format(now)
  const due = { $dateToString: { date: '$dueDate', format: '%Y-%m-%d', timezone } }
  const effective = ['invoices', 'tasks'].includes(page) ? {
    $cond: [{ $and: [
      { $eq: [status, page === 'tasks' ? 'open' : 'sent'] },
      { $ne: [due, null] }, { $lt: [due, today] }
    ] }, 'overdue', status]
  } : status
  const [result] = await Model.aggregate([
    { $match: scope },
    { $project: {
      title: '$' + field, createdAt: 1, dueDate: 1, status: effective, total: 1,
      assignedTo: 1, priority: 1, client: 1
    } },
    { $facet: {
      groups: [{ $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$total' } } }, { $sort: { count: -1 } }],
      days: [
        { $match: { createdAt: { $gte: new Date(now - 7 * 86400000) } } },
        { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } }, count: { $sum: 1 } } }
      ],
      recent: [
        { $sort: { createdAt: -1, _id: -1 } }, { $limit: 6 },
        ...(['tasks', 'tickets'].includes(page) && manageAccounts ? [
          { $lookup: { from: 'users', localField: 'assignedTo', foreignField: '_id', as: 'owner', pipeline: [{ $project: { name: 1 } }] } }
        ] : []),
        ...(page === 'invoices' ? [
          { $lookup: { from: 'clients', localField: 'client', foreignField: '_id', as: 'owner', pipeline: [{ $project: { name: 1 } }] } }
        ] : [])
      ]
    } }
  ])
  const days = dates.map(date => ({
    label: weekday.format(date), count: result.days.find(d => d._id === dateKey.format(date))?.count || 0
  }))
  const groups = result.groups.map(row => ({ ...row, label: labels[row._id] || row._id || 'سایر' }))
  const total = groups.reduce((sum, group) => sum + group.count, 0)
  const sum = (...keys) => groups.filter(row => keys.includes(row._id)).reduce((n, row) => n + row.amount, 0)
  const recent = result.recent.map(row => ({
    ...row, label: labels[row.status] || row.status || '—',
    href: '/sw-admin/' + page + (['tasks', 'tickets', 'invoices'].includes(page) ? '#' + row._id : '')
  }))
  return { page, pages, accessPages, total, groups, recent, days, paid: sum('paid'), unpaid: sum('sent', 'overdue'), late: sum('overdue') }
}
