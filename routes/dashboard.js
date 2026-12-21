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

// ─────────────────────────────────────────
//  ADMIN — DASHBOARD
// ─────────────────────────────────────────
app.get('/sw-admin', requireAdminAuth, async (req, res) => {
  try {
    const { access, manageAccounts } = res.locals
    const insights = await require('../controllers/dashboard-insights')(req, res)
    if (!manageAccounts) {
      const sections = Object.entries(accessPages).filter(([page]) => page !== 'dashboard' && access(page))
      const [tasks, projects] = await Promise.all([
        access('tasks') ? Task.find({ ...taskScope(req, res), isDone: false })
          .select('title dueDate').sort({ dueDate: 1, createdAt: -1 }).limit(5).lean() : [],
        access('projects') ? Project.countDocuments({ status: 'active' }) : null
      ])
      return res.render('admin/member-dashboard', { sections, tasks, projects, insights })
    }
    const now = new Date();

    // شروع هفته
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - 7);

    // شروع بازه ۶ ماهه نمودار
    const chartStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      activeProjects,
      reviewProjects,
      totalClients,
      newClients,
      doneProjects,
      totalProjects,
      openTickets,
      lastTicket,
      recentActivitiesData,
      projectsData,
      ticketsData,
      todayTasksData,
      taskAssignees,
      chartProjects,
      paidRevenueData,
      pendingInvoices,
      pendingRevenueData,
      reviewsForRating
    ] = await Promise.all([
      Project.countDocuments({ status: 'active' }),
      Project.countDocuments({ status: 'review' }),
      Client.countDocuments({ isActive: true }),
      Client.countDocuments({ createdAt: { $gte: weekStart } }),
      Project.countDocuments({ status: 'done' }),
      Project.countDocuments(),
      Ticket.countDocuments({ status: 'open' }),
      Ticket.findOne().sort({ createdAt: -1 }).select('createdAt').lean(),
      Activity.find().sort({ createdAt: -1 }).limit(7).lean(),
      Project.find()
        .populate('client', 'name company')
        .populate('category', 'title')
        .sort({ createdAt: -1 })
        .limit(7)
        .lean(),
      Ticket.find().sort({ createdAt: -1 }).limit(5).lean(),
      Task.find(taskScope(req, res)).sort({ createdAt: -1 }).limit(7).lean(),
      availableTaskAssignees(res),
      Project.find({ createdAt: { $gte: chartStart } })
        .select('createdAt')
        .lean(),
      Invoice.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
      Invoice.countDocuments({ status: { $in: ['draft', 'sent', 'overdue'] } }),
      Invoice.aggregate([{ $match: { status: { $in: ['draft', 'sent', 'overdue'] } } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
      Review.aggregate([{ $match: { isApproved: true, rating: { $gt: 0 } } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }])
    ]);

    // آمار اصلی داشبورد
    const stats = {
      activeProjects: activeProjects || 0,
      reviewProjects: reviewProjects || 0,
      newClients: newClients || 0,
      totalClients: totalClients || 0,
      doneProjects: doneProjects || 0,
      donePct: totalProjects
        ? Math.round((doneProjects / totalProjects) * 100)
        : 0,
      openTickets: openTickets || 0,
      lastTicketAt: lastTicket?.createdAt || null,
      deliveredProjects: doneProjects || 0
    };

    // کارت های کوچک
    const minis = {
      paidAmount: paidRevenueData[0]?.total || 0,
      pendingCount: pendingInvoices || 0,
      pendingAmount: pendingRevenueData[0]?.total || 0,
      ratingAvg: Math.round((reviewsForRating[0]?.avg || 0) * 10) / 10,
      ratingCount: reviewsForRating[0]?.count || 0
    };

    // نمودار ۶ ماه اخیر
    const chart = [];

    for (let i = 5; i >= 0; i--) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const year = date.getFullYear();
      const month = date.getMonth();

      const count = chartProjects.filter(project => {
        if (!project.createdAt) return false;

        const projectDate = new Date(project.createdAt);

        return (
          projectDate.getFullYear() === year &&
          projectDate.getMonth() === month
        );
      }).length;

      chart.push({
        label: new Intl.DateTimeFormat('fa-IR', {
          month: 'long'
        }).format(date),
        val: count,
        h: Math.max(5, count * 10),
        active: i === 0
      });
    }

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
        ? new Date(project.deadline).toLocaleDateString('fa-IR')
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
          ? new Date(project.deadline) < now && project.status !== 'done'
          : false,
        deadline
      };
    });

    // تیکت های اخیر با ساختار مورد نیاز EJS
    const tickets = (ticketsData || []).map((ticket, index) => {
      const ticketName =
        ticket.name ||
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
        name: ticketName,
        initials: initials || '؟',
        preview:
          ticket.subject ||
          ticket.title ||
          ticket.message ||
          ticket.description ||
          'تیکت جدید',
        time: ticket.createdAt || now,
        unread: ticket.isRead === false || ticket.unread === true,
        v: (index % 5) + 1
      };
    });

    // وظایف
    const todayTasks = (todayTasksData || []).map(task => ({
      _id: task._id,
      title: task.title || 'بدون عنوان',
      isDone: Boolean(task.isDone),
      priority: ['high', 'medium', 'low'].includes(task.priority)
        ? task.priority
        : 'medium'
    }));

    // تاریخ امروز
    const todayFa = new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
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
