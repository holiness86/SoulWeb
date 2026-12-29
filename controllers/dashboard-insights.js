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
  prospects: [require('../models/prospect.model'), {$concat:[{$ifNull:['$firstName','']},' ',{$ifNull:['$lastName','']}]}, '$stage'],
  clients: [require('../models/client.model'), 'name', flag('isActive', 'active', 'inactive')],
  blog: [require('../models/blogPost.model'), 'title'],
  portfolio: [require('../models/portfolio.model'), 'title', flag('isPublished', 'published', 'draft')],
  reviews: [require('../models/review.model'), 'text', flag('isApproved', 'approved', 'pending')],
  packages: [require('../models/package.model'), 'name', flag('isActive', 'active', 'inactive')],
  media: [require('../models/media.model'), { $cond: [{ $ne: [{ $ifNull: ['$originalName', ''] }, ''] }, '$originalName', '$filename'] }, '$mimeType'],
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
    accountRole === 'accountant' && pages.includes('invoices') ? 'invoices' : pages[0]
  if (!page) return null
  const [Model, field, status = '$status'] = areas[page]
  const scope = page === 'team' ? { removed: { $ne: true } } : {}
  if (!manageAccounts && ['tasks', 'tickets'].includes(page)) {
    scope.assignedTo = new Types.ObjectId(req.session.user.id)
  }
  const now = Date.now()
  const period = [7, 30, 90].includes(Number(req.query.period)) ? Number(req.query.period) : 7
  const stride = period === 7 ? 1 : period === 30 ? 3 : 10
  const dateAgo = offset => new Date(now - offset * 86400000)
  const today = dateKey.format(now)
  const dateField = page === 'projects' ? '$deadline' : page==='prospects'?'$nextFollowUp':'$dueDate'
  const due = { $dateToString: { date: dateField, format: '%Y-%m-%d', timezone } }
  const late = { $and: [{ $ne: [due, null] }, { $lt: [due, today] }] }
  const effective = ['invoices', 'tasks'].includes(page) ? {
    $cond: [{ $and: [{ $eq: [status, page === 'tasks' ? 'open' : 'sent'] }, late] }, 'overdue', status]
  } : status
  const focus = {
    tasks: ['وظایف باز', { status: { $in: ['open', 'overdue'] } }],
    invoices: ['در انتظار پرداخت', { status: { $in: ['sent', 'overdue'] } }],
    tickets: ['نیازمند پاسخ', { status: 'open' }],
    prospects: ['پیگیری مشتریان بالقوه', {status:{$nin:['توافق شد','عدم همکاری']},dueDate:{$gt:'',$lte:today},client:null}],
    projects: ['پروژه‌های جاری', { status: { $in: ['active', 'review', 'hold'] } }],
    reviews: ['نیازمند تأیید', { status: 'pending' }],
    blog: ['پیش‌نویس‌ها', { status: 'draft' }],
    portfolio: ['پیش‌نویس‌ها', { status: 'draft' }],
    clients: ['مشتریان فعال', { status: 'active' }],
    packages: ['بسته‌های فعال', { status: 'active' }],
    team: ['اعضای منتشرنشده', { status: 'draft' }]
  }[page]
  const owner = ['tasks', 'tickets'].includes(page) && manageAccounts
  const join = owner || page === 'invoices' ? [
    { $lookup: { from: owner ? 'users' : 'clients', localField: owner ? 'assignedTo' : 'client',
      foreignField: '_id', as: 'owner', pipeline: [{ $project: { name: 1 } }] } }
  ] : []
  const [result] = await Model.aggregate([
    { $match: scope },
    { $project: {
      title: typeof field === 'string' ? '$' + field : field, createdAt: 1, dueDate: dateField, status: effective, total: 1,
      assignedTo: 1, priority: 1, client: 1, progress: 1,
      urgent: { $in: ['$priority', ['high', 'urgent']] },
      undated: { $eq: [{ $ifNull: [dateField, null] }, null] }
    } },
    { $facet: {
      groups: [{ $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$total' } } }, { $sort: { count: -1 } }],
      days: [
        { $match: { createdAt: { $gte: dateAgo(period * 2) } } },
        { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } }, count: { $sum: 1 } } }
      ],
      recent: [{ $sort: { createdAt: -1, _id: -1 } }, { $limit: 8 }, ...join],
      ...(focus ? {
        queue: [{ $match: focus[1] }, { $sort: { undated: 1, dueDate: 1, urgent: -1, createdAt: 1, _id: 1 } }, { $limit: 8 }, ...join],
        pending: [{ $match: focus[1] }, { $count: 'value' }]
      } : {})
    } }
  ])
  const counts = new Map(result.days.map(row => [row._id, row.count]))
  const daily = Array.from({ length: period * 2 }, (_, index) => {
    const date = dateAgo(period * 2 - index - 1)
    return { date, count: counts.get(dateKey.format(date)) || 0 }
  })
  const totalOf = rows => rows.reduce((sum, row) => sum + row.count, 0)
  const previous = totalOf(daily.slice(0, period))
  const current = totalOf(daily.slice(period))
  const short = new Intl.DateTimeFormat('fa-IR', { timeZone: timezone, day: 'numeric', month: 'numeric' })
  const days = []
  for (let i = period; i < daily.length; i += stride) {
    const chunk = daily.slice(i, i + stride)
    days.push({
      count: totalOf(chunk),
      label: stride === 1 ? weekday.format(chunk[0].date) : short.format(chunk[0].date),
      range: short.format(chunk[0].date) + (stride === 1 ? '' : ' تا ' + short.format(chunk.at(-1).date))
    })
  }
  const groups = result.groups.map(row => ({ ...row, label: labels[row._id] || row._id || 'سایر' }))
  const total = totalOf(groups)
  const sum = (...keys) => groups.filter(row => keys.includes(row._id)).reduce((n, row) => n + row.amount, 0)
  function format(row) {
    return {
      ...row, label: labels[row.status] || row.status || '—',
      late: row.status === 'overdue' || (page==='prospects' && !!row.dueDate && row.dueDate<today && !['توافق شد','عدم همکاری'].includes(row.status)) || (page === 'projects' && row.dueDate && !['done', 'cancelled'].includes(row.status) && dateKey.format(row.dueDate) < today),
      href: '/sw-admin/' + page + (['projects','prospects','clients'].includes(page)?'/'+row._id:['tasks','tickets','invoices'].includes(page)?'#'+row._id:'')
    }
  }
  return {
    page, pages, accessPages, total, groups, days, period, current, previous, stride,
    recent: result.recent.map(format), queue: (result.queue || []).map(format),
    focusLabel: focus?.[0], pending: result.pending?.[0]?.value || 0,
    paid: sum('paid'), unpaid: sum('sent', 'overdue'), late: sum('overdue')
  }
}
