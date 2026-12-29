const dashboardInsights = require('../controllers/dashboard-insights')
const { taskScope, availableTaskAssignees } = require('../controllers/task-access')
const moment     = require('jalali-moment');
const Client    = require('../models/client.model')
const Project   = require('../models/project.model')
const Invoice   = require('../models/invoice.model')
const Ticket    = require('../models/Ticket.model')
const Task      = require('../models/task.model')
const Activity  = require('../models/activity.model')
const Review    = require('../models/review.model')
const { requireAdminAuth, accessPages } = require('../middlewares/auth')
const app = require('express').Router()
const { panelSearch } = require('../controllers/panel-search')
const searchThrottle = require('../middlewares/security').throttle({limit:100,windowMs:60000})
app.get('/sw-admin/api/search', requireAdminAuth, searchThrottle, panelSearch)


// ─────────────────────────────────────────
//  ADMIN — DASHBOARD
// ─────────────────────────────────────────
app.get('/sw-admin', requireAdminAuth, async (req, res) => {
  try {
    if (req.get('X-Panel-View') === 'insights') {
      return res.render('admin/partials/_insights', { insights: await dashboardInsights(req, res) })
    }
    const { access, manageAccounts } = res.locals
    const now = new Date()
    const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran", dateStyle: "short" })
    const today = calendar.format(now)
    if (!manageAccounts) {
      const sections = Object.entries(accessPages).filter(([page]) => page !== 'dashboard' && access(page))
      const [insights, tasks, projects, tickets] = await Promise.all([
        dashboardInsights(req, res),
        access('tasks') ? Task.find({ ...taskScope(req, res), isDone: false, dueDate: { $type: "date" } })
          .select('title dueDate').sort({ dueDate: 1, createdAt: -1 }).limit(5).lean() : [],
        access('projects') ? Project.countDocuments({ status: 'active' }) : null,
        access('tickets') ? Ticket.find({ assignedTo: req.session.user.id, status: 'open' })
          .select('subject priority ticketNo').sort({ priority: -1, createdAt: 1 }).limit(5).lean() : []
      ])
      for (const task of tasks) task.late = calendar.format(task.dueDate) < today
      return res.render('admin/member-dashboard', { sections, tasks, projects, tickets, insights })
    }
    const weekStart = new Date(now.getTime() - 7 * 86400000)
    const start = moment(now).utcOffset(210).locale('en').startOf('jMonth').subtract(5, 'jMonth')
    const months = Array.from({ length: 7 }, (_, index) => start.clone().add(index, 'jMonth'))
    const [
      insights, projectTotals, clients, recentActivitiesData, projectsData, ticketsData,
      todayTasksData, taskAssignees, invoiceTotals, reviewsForRating
    ] = await Promise.all([
      dashboardInsights(req, res),
      Project.aggregate([{ $facet: {
        statuses: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        months: [
          { $match: { createdAt: { $gte: start.toDate(), $lt: months[6].toDate() } } },
          { $bucket: { groupBy: '$createdAt', boundaries: months.map(m => m.toDate()), output: { count: { $sum: 1 } } } }
        ]
      } }]),
      Client.aggregate([{ $group: { _id: null,
        active: { $sum: { $cond: ['$isActive', 1, 0] } },
        added: { $sum: { $cond: [{ $gte: ['$createdAt', weekStart] }, 1, 0] } }
      } }]),
      Activity.find().sort({ createdAt: -1 }).limit(7).lean(),
      Project.find().select('title client category status progress deadline')
        .populate('client', 'name company').populate('category', 'title').sort({ createdAt: -1 }).limit(7).lean(),
      Ticket.find().select('requesterName subject status createdAt').sort({ createdAt: -1 }).limit(5).lean(),
      Task.find(taskScope(req, res)).select('title priority isDone dueDate assignedTo')
        .populate('assignedTo', 'name').sort({ isDone: 1, createdAt: -1 }).limit(7).lean(),
      availableTaskAssignees(res),
      Invoice.aggregate([{ $match: { status: { $in: ['sent', 'overdue', 'paid'] } } },
        { $group: { _id: { $eq: ['$status', 'paid'] }, total: { $sum: '$total' }, count: { $sum: 1 } } }]),
      Review.aggregate([{ $match: { isApproved: true, rating: { $gt: 0 } } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }])
    ])
    const summary = projectTotals[0]
    const counts = Object.fromEntries(summary.statuses.map(item => [item._id, item.count]))
    const total = summary.statuses.reduce((sum, item) => sum + item.count, 0)
    const stats = {
      activeProjects: counts.active || 0, reviewProjects: counts.review || 0,
      newClients: clients[0]?.added || 0, totalClients: clients[0]?.active || 0,
      doneProjects: counts.done || 0, donePct: total ? Math.round((counts.done || 0) * 100 / total) : 0,
      openTickets: res.locals.ticketBadge, lastTicketAt: ticketsData[0]?.createdAt
    }
    const pending = invoiceTotals.find(row => !row._id)
    const minis = {
      paidAmount: invoiceTotals.find(row => row._id)?.total || 0,
      pendingCount: pending?.count || 0, pendingAmount: pending?.total || 0,
      ratingAvg: Math.round((reviewsForRating[0]?.avg || 0) * 10) / 10,
      ratingCount: reviewsForRating[0]?.count || 0
    }
    const peak = Math.max(1, ...summary.months.map(row => row.count))
    const chart = months.slice(0, 6).map((month, index) => {
      const val = summary.months.find(row => +row._id === +month)?.count || 0
      return { label: month.clone().locale('fa').format('jMMMM'), val, h: Math.round(100 * val / peak), active: index === 5 }
    })

    // فعالیت های اخیر
    const recentActivities = (recentActivitiesData || []).map(activity => ({
      ...activity,
      title: activity.title || 'فعالیت جدید',
      icon: activity.icon || 'bi-lightning-charge-fill',
      colorVariant: activity.colorVariant || 'accent',
      createdAt: activity.createdAt || now
    }));

    // پروژه های اخیر با ساختار مورد نیاز EJS
    const statusLabels = {
      active: { label: 'در حال انجام', cls: 'active' },
      review: { label: 'در حال بررسی', cls: 'warning' },
      done: { label: 'تکمیل شده', cls: 'success' },
      hold: { label: 'متوقف', cls: 'secondary' },
      pending: { label: 'در انتظار', cls: 'secondary' },
      cancelled: { label: 'لغو شده', cls: 'danger' }
    };

    const projects = (projectsData || []).map(project => {
      const status = statusLabels[project.status] || {
        label: project.status || 'نامشخص',
        cls: 'secondary'
      };

      const progress = Math.min(
        100,
        Math.max(0, Number(project.progress) || 0)
      );

      const deadline = project.deadline
        ? new Date(project.deadline).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })
        : '—';

      return {
        name: project.name || project.title || 'بدون عنوان',
        type: project.type || '',
        client:
          project.client?.company ||
          project.client?.name ||
          'بدون مشتری',
        cat:
          project.category?.title ||
          project.category ||
          '—',
        cls: status.cls,
        label: status.label,
        prog: progress,
        urgent: project.deadline
          ? calendar.format(project.deadline) < today && !['done','cancelled'].includes(project.status)
          : false,
        deadline
      };
    });

    // تیکت های اخیر با ساختار مورد نیاز EJS
    const tickets = (ticketsData || []).map((ticket, index) => {
      const ticketName =
        ticket.requesterName ||
        ticket.user?.name ||
        ticket.client?.name ||
        ticket.sender?.name ||
        'کاربر';

      const initials = String(ticketName)
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map(part => part[0] || '')
        .join('');

      return {
        id: ticket._id, name: ticketName,
        initials: initials || '؟',
        preview:
          ticket.subject ||
          ticket.title ||
          ticket.message ||
          ticket.description ||
          'تیکت جدید',
        time: ticket.createdAt || now,
        unread: ticket.status === 'open',
        v: (index % 5) + 1
      };
    });

    // وظایف
    const todayTasks = (todayTasksData || []).map(task => ({
      _id: task._id,
      owner: task.assignedTo?.name || 'بدون مسئول',
      title: task.title || 'بدون عنوان',
      isDone: Boolean(task.isDone),
      priority: ['high', 'medium', 'low'].includes(task.priority)
        ? task.priority
        : 'medium'
    }));

    // تاریخ امروز
    const todayFa = new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric', timeZone: 'Asia/Tehran',
      month: 'long',
      day: 'numeric'
    }).format(now);

    res.render('admin/Dashboard', {
      insights,
      stats,
      minis,
      chart,
      recentActivities,
      projects,
      tickets,
      todayTasks,
      taskAssignees, taskUserId: req.session.user.id,
      todayFa
    });

  } catch (err) {
    console.error('Dashboard Error:', err);
    res.status(500).render('500');
  }
});
// ─────────────────────────────────────────
//  ADMIN — REPORTS
// ─────────────────────────────────────────
app.get('/sw-admin/reports' , requireAdminAuth , async (req, res) => {
  try {
    const RANGES = {
      '6m':     { label: '۶ ماه اخیر', months: 6 },
      '12m':    { label: '۱۲ ماه اخیر', months: 12 },
      year:     { label: 'امسال', months: 12 },
      lastyear: { label: 'سال گذشته', months: 12 }
    }
    const range = RANGES[req.query.range] ? req.query.range : '6m'
    const { label: rangeLabel, months: n } = RANGES[range]

    // بازهٔ زمانی (ماه شمسی)
    const now = moment().locale('en')
    let start
    if (range === '6m' || range === '12m') start = now.clone().startOf('jMonth').subtract(n - 1, 'jMonth')
    else if (range === 'year') start = now.clone().startOf('jYear')
    else start = now.clone().subtract(1, 'jYear').startOf('jYear')

    const end = start.clone().add(n, 'jMonth').subtract(1, 'ms')
    const prevStart = start.clone().subtract(n, 'jMonth')
    const prevEnd = start.clone().subtract(1, 'ms')

    const s = start.toDate(), e = end.toDate(), ps = prevStart.toDate(), pe = prevEnd.toDate()
    const inRange = (d, a, b) => d && new Date(d) >= a && new Date(d) <= b

    // ماه‌های بازه برای محور نمودار
    const buckets = []
    for (let i = 0; i < n; i++) {
      const m = start.clone().add(i, 'jMonth')
      buckets.push({ key: m.format('jYYYY-jMM'), label: m.clone().locale('fa').format('jMMMM'), revenue: 0, projects: 0, done: 0, clients: 0 })
    }
    const bucketOf = (d) => buckets.find(b => b.key === moment(d).locale('en').format('jYYYY-jMM'))

    const [invoices, projects, clients, reviews] = await Promise.all([
      Invoice.find().select('total status issueDate createdAt paidAt client').lean(),
      Project.find().select('status createdAt updatedAt completedAt category client').populate('category', 'title').lean(),
      Client.find().select('name company isActive createdAt').lean(),
      Review.find({ isApproved: true }).select('rating').lean()
    ])

    const paidDate = (inv) => inv.paidAt || inv.issueDate || inv.createdAt
    const doneDate = (p) => p.completedAt || p.updatedAt || p.createdAt

    const paid = invoices.filter(inv => inv.status === 'paid')
    let revenue = 0, prevRevenue = 0
    paid.forEach(inv => {
      const d = paidDate(inv), t = Number(inv.total) || 0
      if (inRange(d, s, e)) { revenue += t; const b = bucketOf(d); if (b) b.revenue += t }
      else if (inRange(d, ps, pe)) prevRevenue += t
    })

    let done = 0, prevDone = 0
    projects.filter(p => p.status === 'done').forEach(p => {
      const d = doneDate(p)
      if (inRange(d, s, e)) { done++; const b = bucketOf(d); if (b) b.done++ }
      else if (inRange(d, ps, pe)) prevDone++
    })

    projects.forEach(p => {
      if (inRange(p.createdAt, s, e)) { const b = bucketOf(p.createdAt); if (b) b.projects++ }
    })

    let newClients = 0, prevNewClients = 0
    clients.forEach(c => {
      if (inRange(c.createdAt, s, e)) { newClients++; const b = bucketOf(c.createdAt); if (b) b.clients++ }
      else if (inRange(c.createdAt, ps, pe)) prevNewClients++
    })

    // درصد تغییر نسبت به بازهٔ قبل (اگر بازهٔ قبل صفر باشد null = نمایش داده نمی‌شود)
    const trend = (cur, prev) => prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null

    // میانگین امتیاز نظرات تأییدشده (اگر فیلد rating وجود نداشته باشد null می‌شود)
    const rated = reviews.filter(r => Number(r.rating) > 0)
    const ratingAvg = rated.length ? Math.round((rated.reduce((a, r) => a + Number(r.rating), 0) / rated.length) * 10) / 10 : null

    // پروژه‌های ثبت‌شده در بازه بر اساس نوع
    const typeMap = {}
    projects.filter(p => inRange(p.createdAt, s, e)).forEach(p => {
      const title = (p.category && p.category.title) || 'بدون نوع'
      typeMap[title] = (typeMap[title] || 0) + 1
    })
    const types = Object.keys(typeMap).map(title => ({ title, count: typeMap[title] })).sort((a, b) => b.count - a.count).slice(0, 6)

    // برترین مشتریان بر اساس درآمد فاکتورهای پرداخت‌شده در بازه
    const byClient = {}
    paid.filter(inv => inRange(paidDate(inv), s, e) && inv.client).forEach(inv => {
      const id = String(inv.client)
      byClient[id] = (byClient[id] || 0) + (Number(inv.total) || 0)
    })
    const projectCount = {}
    projects.forEach(p => { if (p.client) projectCount[String(p.client)] = (projectCount[String(p.client)] || 0) + 1 })
    const clientById = {}
    clients.forEach(c => { clientById[String(c._id)] = c })
    const topClients = Object.keys(byClient)
      .map(id => ({
        name: clientById[id] ? (clientById[id].company || clientById[id].name) : 'مشتری حذف‌شده',
        projects: projectCount[id] || 0,
        revenue: byClient[id]
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)

    // وضعیت فاکتورهای صادرشده در بازه
    const invoiceStatus = { paid: 0, sent: 0, overdue: 0, draft: 0, cancelled: 0 }
    invoices.filter(inv => inRange(inv.issueDate || inv.createdAt, s, e)).forEach(inv => {
      if (invoiceStatus[inv.status] !== undefined) invoiceStatus[inv.status]++
    })

    res.render('admin/Reports', {
      range,
      rangeLabel,
      months: buckets.map(b => b.label),
      series: {
        revenue : buckets.map(b => b.revenue),
        projects: buckets.map(b => b.projects),
        done    : buckets.map(b => b.done),
        clients : buckets.map(b => b.clients)
      },
      kpi: {
        revenue   : { value: revenue, trend: trend(revenue, prevRevenue) },
        done      : { value: done, trend: trend(done, prevDone) },
        newClients: { value: newClients, trend: trend(newClients, prevNewClients), active: clients.filter(c => c.isActive).length },
        rating    : { avg: ratingAvg, count: rated.length }
      },
      types,
      topClients,
      invoiceStatus
    })
  } catch (err) {
    res.status(500).render('500')
  }
})

module.exports = app
