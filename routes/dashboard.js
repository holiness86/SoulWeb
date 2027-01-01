const dashboardInsights = require('../controllers/dashboard-insights')
const {managementAttention}=require('../controllers/management-attention')
const {managementReport}=require('../controllers/management-report')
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
      const [insights, attention, tasks, projects, tickets] = await Promise.all([
        dashboardInsights(req, res).catch(error=>{console.warn('Dashboard insights unavailable',error.name);return null}),
        managementAttention(req,res,now),
        access('tasks') ? Task.find({ ...taskScope(req, res), isDone: false, dueDate: { $type: "date" } })
          .select('title dueDate').sort({ dueDate: 1, createdAt: -1 }).limit(5).lean() : [],
        access('projects') ? Project.countDocuments({ status: 'active' }) : null,
        access('tickets') ? Ticket.find({ assignedTo: req.session.user.id, status: 'open' })
          .select('subject priority ticketNo').sort({ priority: -1, createdAt: 1 }).limit(5).lean() : []
      ])
      for (const task of tasks) task.late = calendar.format(task.dueDate) < today
      return res.render('admin/member-dashboard', { sections, tasks, projects, tickets, insights, attention })
    }
    const weekStart = new Date(now.getTime() - 7 * 86400000)
    const start = moment(now).utcOffset(210).locale('en').startOf('jMonth').subtract(5, 'jMonth')
    const months = Array.from({ length: 7 }, (_, index) => start.clone().add(index, 'jMonth'))
    const [
      insights, attention, projectTotals, clients, recentActivitiesData, projectsData, ticketsData,
      todayTasksData, taskAssignees, invoiceTotals, reviewsForRating
    ] = await Promise.all([
      dashboardInsights(req, res).catch(error=>{console.warn('Dashboard insights unavailable',error.name);return null}),
      managementAttention(req,res,now),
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
        id:project._id, name: project.name || project.title || 'بدون عنوان',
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
      insights, attention,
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
app.get('/sw-admin/reports',requireAdminAuth,async(req,res)=>{
  try {
    res.render('admin/Reports',await managementReport(req,res))
  } catch(err) {
    console.error('Reports error:',err.name)
    res.status(500).render('500')
  }
})

app.get('/sw-admin/reports/export',requireAdminAuth,async(req,res)=>{
  const report=await managementReport(req,res),v=report.visibility
  const metrics=[
    ...(v.financial?[['دریافتی','revenue']]:[]),...(v.costs?[['هزینه','cost'],['خالص نقدی','net']]:[]),
    ...(v.projects?[['پروژه جدید','projects'],['پروژه تحویل شده','done']]:[]),
    ...(v.clients?[['مشتری جدید','clients']]:[]),...(v.crm?[['سرنخ جدید','leads'],['تبدیل CRM','converted']]:[]),
    ...(v.tasks?[['وظیفه انجام شده','tasks']]:[])
  ]
  const rows=[['سال/ماه شمسی','نام ماه',...metrics.map(m=>m[0])],...report.months.map((month,i)=>[report.monthKeys[i],month,...metrics.map(m=>report.series[m[1]][i])])]
  const csvCell = require('../controllers/csv-cell')
  const csv=rows.map(row=>row.map(csvCell).join(',')).join('\r\n')
  res.setHeader('Content-Type','text/csv; charset=utf-8')
  res.setHeader('Content-Disposition','attachment; filename=management-report-'+report.range+'.csv')
  res.send('\uFEFF'+csv)
})
module.exports = app
