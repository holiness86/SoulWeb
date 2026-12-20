const express    = require('express')
const mongoose   = require('mongoose')
const bcrypt     = require('bcryptjs')
const path       = require('path')
const fs         = require('fs')
const multer     = require('multer')
const ExcelJS    = require('exceljs')
const puppeteer  = require('puppeteer-core')
const ejs        = require('ejs')
const session    = require('express-session');
const moment     = require('jalali-moment');
const methodOverride = require('method-override');
const uploadStorage = require('./upload-storage')
require('dotenv').config();

const app = express()

// ─────────────────────────────────────────
//  MIDDLEWARE
// ─────────────────────────────────────────
app.set('view engine', 'ejs')
app.set('views', path.join(__dirname, 'views'))
app.use('/uploads', express.static(uploadStorage.root, { dotfiles: 'deny' }))
// Missing uploads must not fall through to an obsolete copy in the deployment.
app.use('/uploads', (req, res) => res.sendStatus(404))
app.get(['/manifest.json', '/static/manifest.json', '/static/manifest.webmanifest'], (req, res) =>
  res.type('application/manifest+json').sendFile(path.join(__dirname, 'manifest.json')))
app.use(express.static(path.join(__dirname, 'public')))
app.use(express.urlencoded({ extended: true }))
app.use(express.json())
app.use(methodOverride('_method'))
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

async function launchBrowser() {
  return await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox'
    ]
  })
}
if(process.env.NODE_ENV==='production'){
  app.set('trust proxy',1)
}
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV==='production',
    httpOnly: true,
    sameSite:'lax',
    maxAge: 1000 * 60 * 60 * 24 // 1 day
  }
}));

const accessPages = {
  dashboard: 'داشبورد', projects: 'پروژه‌ها', tasks: 'وظایف', clients: 'مشتریان',
  tickets: 'تیکت‌ها', invoices: 'فاکتورها', reports: 'گزارش‌ها', blog: 'وبلاگ',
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
  const access = page => owner ? 'edit' : user.permissions?.[page] ||
    (!user.permissions && page !== 'team' ? 'edit' : page === 'tasks' ? 'view' : undefined)
  res.locals.access = access
  res.locals.manageAccounts = owner
  const path = req.originalUrl.split('?')[0].toLowerCase().replace(/^\/sw-admin(?=\/|$)/, '').replace(/\/+$/, '')
  const section = path.split('/')[1] || 'dashboard'
  let page = section
  if (section === 'api') page = path === '/api/notifications' ? 'tickets' : path.startsWith('/api/media') ? 'media' : ''
  if (section === 'blog-form' || section === 'categories') page = 'blog'
  if (section === 'service-categories') page = access('projects') === 'edit' ? 'projects' : 'portfolio'
  const write = !['GET', 'HEAD'].includes(req.method) || section === 'blog-form' ||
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




const toEnglishDigits = (str) => {
  if (!str) return str
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹'
  const arabicDigits  = '٠١٢٣٤٥٦٧٨٩'
  return String(str)
    .replace(/[۰-۹]/g, d => String(persianDigits.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(arabicDigits.indexOf(d)))
}

const normalizeDate = (value) => {
  if (!value) return null
  const cleaned = toEnglishDigits(value).trim()
  const parsed = moment(cleaned, 'jYYYY/jMM/jDD', true)
  if (!parsed.isValid() || parsed.format('jYYYY/jMM/jDD') !== cleaned) return null
  return parsed.locale('en').toDate()
}

const normalizeTechStack = (value) => {
  if (!value) return []
  if (Array.isArray(value)) {
    return value.map(item => String(item).trim()).filter(Boolean)
  }
  return String(value).split(/[,،·|]/).map(item => item.trim()).filter(Boolean)
}

const normalizeProgress = (value) => {
  const num = parseInt(toEnglishDigits(value), 10)
  if (Number.isNaN(num)) return 0
  return Math.max(0, Math.min(100, num))
}
// browser = await puppeteer.launch({
//   executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
//   headless: true
// })

// ─────────────────────────────────────────
//  MODELS
// ─────────────────────────────────────────
const User      = require('./models/user.model')
const push = require('./push')
push.install(app)
const Client    = require('./models/client.model')
const Project   = require('./models/project.model')
const Invoice   = require('./models/invoice.model')
const Ticket    = require('./models/Ticket.model')
const Task      = require('./models/task.model')
const Activity  = require('./models/activity.model')
const Portfolio = require('./models/portfolio.model')
const Review    = require('./models/review.model')
const Package   = require('./models/package.model')
const BlogPost  = require('./models/blogPost.model')
const Setting   = require('./models/setting.model')
const Category  = require('./models/category')
const Media     = require('./models/media.model')
const TeamMember = require('./models/teamMember.model')
const migrateTeamMembers = require('./migrations/team-members')
const { randomUUID } = require('node:crypto')
const mediaLibrary = require('./media-library')
app.locals.mediaProfiles = mediaLibrary.profiles
const actions = require('./admin-actions')
app.use('/sw-admin', actions.notices)
app.post('/sw-admin/actions/:token/undo', requireAdminAuth, actions.undo)


// ─────────────────────────────────────────
// ADMIN LOCALS — اطلاعات مشترک هدر و سایدبار
// ─────────────────────────────────────────

app.use('/sw-admin', async (req, res, next) => {
    const admin = req.session?.user;

    if (!admin) return next();

    try {
        const name = String(admin.name || 'مدیر').trim();
        const words = name.split(/\s+/).filter(Boolean);

        res.locals.adminUser = {
            name: name,
            role: admin.role || 'مدیر',
            initials: words.slice(0, 2).map(w => w[0]).join('')
        };

        const openTickets = await Ticket.countDocuments({
            status: 'open'
        });

        res.locals.ticketBadge = openTickets;
        res.locals.notifCount = openTickets;

    } catch (err) {
        console.error('Admin locals error:', err);

        res.locals.ticketBadge = 0;
        res.locals.notifCount = 0;
    }

    next();
});


// ─────────────────────────────────────────
// ADMIN — LIVE NOTIFICATIONS API
// ─────────────────────────────────────────

app.get('/sw-admin/media', requireAdminAuth, async (req, res) => {
  try {
    const items = await Media.find().sort({ createdAt: -1 }).lean()
    res.render('admin/Media', { items })
  } catch (err) {
    console.error('Media page error:', err)
    res.status(500).send('خطا در بارگذاری کتابخانه رسانه')
  }
})

app.get('/sw-admin/api/media', requireAdminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await Media.find().sort({ createdAt: -1 }).lean())
})

app.post('/sw-admin/api/media', requireAdminAuth, mediaLibrary.parseUpload, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'فایل تصویر انتخاب نشده یا نوع فایل پشتیبانی نمی‌شود' })
    const item = await actions.create(req, Media, {
      url: `/uploads/media/${req.file.filename}`,
      filename: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      alt: String(req.body.alt || '').trim(),
      description: String(req.body.description || '').trim()
    })
    res.status(201).json(item)
  } catch (err) {
    if (req.file) await fs.promises.unlink(req.file.path).catch(() => {})
    console.error('Media upload error:', err)
    res.status(500).json({ message: 'خطا در ذخیره تصویر' })
  }
})

app.patch('/sw-admin/api/media/:id', requireAdminAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ message: 'شناسه نامعتبر است' })
    const item = await actions.change(req, Media, req.params.id, {
      alt: String(req.body.alt || '').trim(),
      description: String(req.body.description || '').trim()
    }, { new: true, runValidators: true })
    if (!item) return res.status(404).json({ message: 'رسانه پیدا نشد' })
    res.json(item)
  } catch (err) {
    console.error('Media update error:', err)
    res.status(500).json({ message: 'خطا در ذخیره توضیحات رسانه' })
  }
})

app.get('/sw-admin/api/notifications', requireAdminAuth, async (req, res) => {
    try {
        const [tickets, latest] = await Promise.all([
            Ticket.countDocuments({ status: 'open' }),

            Ticket.find({ status: 'open' })
                .sort({ createdAt: -1 })
                .limit(6)
                .lean()
        ]);

        res.json({
            tickets,
            items: latest.map(t => ({
                id: t._id,
                title: t.subject || 'تیکت جدید',
                body: t.requesterName
                    ? `از طرف ${t.requesterName}`
                    : '',
                href: '/sw-admin/tickets',
                at: t.createdAt
            }))
        });

    } catch (err) {
        console.error('Notifications API error:', err);

        res.status(500).json({
            tickets: 0,
            items: []
        });
    }
});

// ─────────────────────────────────────────
//  DB + SERVER START
// ─────────────────────────────────────────
// const DB_URL = 'mongodb://admin:pM8U6IsnbQBsnGspAg1f@soulwebdb-ttk-service:27017/admin'
const DB_URL = process.env.MONGO_URL
const PORT   = process.env.PORT||3000

if (require.main === module) uploadStorage.initialize()
  .then(() => mongoose.connect(DB_URL))
  .then(migrateTeamMembers)
  .then(async () => {
    await Client.createIndexes()
    const indexes = await Client.collection.indexes()
    if (indexes.some(index => index.name === 'email_1' && index.unique && index.key.email === 1 && Object.keys(index.key).length === 1)) {
      try {
        await Client.collection.dropIndex('email_1')
      } catch (err) {
        if (err.codeName !== 'IndexNotFound') throw err
      }
    }
  })
  .then(mediaLibrary.indexLegacyCovers)
  .then(() => {
    console.log('DB is connected ✅')
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT} ðŸš€`)
    })
  })
  .catch(err => {
    console.error('Server initialization failed ❌', err.message)
    process.exit(1)
  })



// ─────────────────────────────────────────
//  MULTER CODE
// ─────────────────────────────────────────
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const dir = uploadStorage.directory('portfolio')
    fs.mkdir(dir, { recursive: true }, err => cb(err, dir))
  },
  filename: function (req, file, cb) {
    const uniqueName = Date.now() + path.extname(file.originalname)
    cb(null, uniqueName)
  }
})

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) return cb(new Error('Only image files are allowed'));
    cb(null, true);
  }
})
const blogStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = uploadStorage.directory('blog')
    fs.mkdir(dir, { recursive: true }, err => cb(err, dir))
  },
  filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname).toLowerCase())
})
const blogUpload = multer({
  storage: blogStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) return cb(new Error('Only image files are allowed'));
    cb(null, true);
  }
})
// ─────────────────────────────────────────
//  PUBLIC ROUTES
// ─────────────────────────────────────────
app.get('/', async (req, res) => {
  try {
    const [portfolio, packages, siteSetting] = await Promise.all([
      Portfolio.find({ isPublished: true }).sort({ order: 1 }),
      Package.find({ isActive: true }).sort({ order: 1, createdAt: -1 }),
      Setting.findOne().lean()
    ]);

    res.render('index', {
      projects:portfolio,
      plans:packages,
      siteSetting
    });

  } catch (err) {
    console.error(err);
    res.status(500).send('Server Error');
  }
});



// ─────────────────────────────────────────
//  ADMIN — DASHBOARD
// ─────────────────────────────────────────
app.get('/sw-admin', requireAdminAuth, async (req, res) => {
  try {
    const now = new Date();

    // شروع هفته
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - 7);

    // شروع بازه Û¶ ماهه نمودار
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

    // نمودار Û¶ ماه اخیر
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
    res.status(500).send('خطا در بارگذاری داشبورد');
  }
});

// ─────────────────────────────────────────
//  ADMIN — PROJECTS
// ─────────────────────────────────────────
app.get('/sw-admin/projects', requireAdminAuth, async (req, res) => {
  try {

    const { status, search } = req.query
    const filter = {}

    if (status) filter.status = status
    if (search) filter.title = { $regex: search, $options: 'i' }

    const projects = await Project.find(filter)
      .populate('client', 'name company')
      .populate('category', 'title slug')
      .sort({ createdAt: -1 })
      .lean()

    const clients = await Client.find({ isActive: true })
      .sort({ name: 1 })
      .lean()

    const serviceCategories = await Category.find({ type: 'service', isActive: true }).sort({ order: 1, title: 1 }).lean()
const kanbanColumns = [
  { key: 'todo', title: 'در انتظار' },
  { key: 'inprogress', title: 'در حال انجام' },
  { key: 'review', title: 'در حال بررسی' },
  { key: 'done', title: 'انجام‌شده' }
];

const defaultTechOptions = ['HTML', 'CSS', 'JavaScript', 'Node.js', 'React', 'MongoDB'];

res.render('admin/Projects', {
  projects,
  clients,
  serviceCategories,
  kanbanColumns,
  defaultTechOptions,
  query: req.query
});



  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در بارگذاری پروژه‌ها')
  }
})



// app.post('/sw-admin/projects', async (req, res) => {
//   try {
//     const { title, description, client, type, techStack,
//             status, progress, deadline, price, tags } = req.body

//     // createdBy: در پروژه واقعی از session میاد — فعلا placeholder
//     const ADMIN_PLACEHOLDER_ID = '000000000000000000000001'

//     await Project.create({
//       title, description, client, type,
//       techStack : techStack ? techStack.split(',').map(t => t.trim()) : [],
//       status    : status || 'active',
//       progress  : Number(progress) || 0,
//       deadline  : deadline || null,
//       price     : Number(price) || 0,
//       tags      : tags ? tags.split(',').map(t => t.trim()) : [],
//       createdBy : ADMIN_PLACEHOLDER_ID
//     })

//     // ثبت فعالیت
//     await Activity.create({
//       type        : 'project_created',
//       title       : `پروژه جدید «${title}» ثبت شد`,
//       icon        : 'bi-file-earmark-plus-fill',
//       colorVariant: 'main'
//     })

//     res.redirect('/sw-admin/projects')
//   } catch (err) {
//     console.error(err)
//     res.status(500).send('خطا در ثبت پروژه')
//   }
// })

app.post('/sw-admin/projects/:id/update', requireAdminAuth, async (req, res) => {
  try {
    const {
      title,
      client,
      category,
      status,
      progress,
      startDate,
      deadline,
      techStack,
      description
    } = req.body

    if (!title || !String(title).trim() || !client || !category) {
      return res.status(400).send('نام پروژه، مشتری و نوع پروژه الزامی هستند')
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id) ||
        !mongoose.Types.ObjectId.isValid(client) ||
        !mongoose.Types.ObjectId.isValid(category)) {
      return res.status(400).send('شناسه پروژه، مشتری یا نوع پروژه معتبر نیست')
    }

    const current = await Project.findById(req.params.id).select('client category').lean()
    if (!current) return res.status(404).send('پروژه پیدا نشد')

    const [validClient, validCategory] = await Promise.all([
      String(current.client) === client || Client.exists({ _id: client, isActive: true }),
      String(current.category) === category || Category.exists({ _id: category, type: 'service', isActive: true })
    ])
    if (!validClient || !validCategory) {
      return res.status(400).send('مشتری یا نوع پروژه انتخاب‌شده معتبر نیست')
    }

    const parsedStartDate = normalizeDate(startDate)
    const parsedDeadline  = normalizeDate(deadline)

    if (startDate && !parsedStartDate) {
      return res.status(400).send('تاریخ شروع نامعتبر است')
    }
    if (deadline && !parsedDeadline) {
      return res.status(400).send('تاریخ ددلاین نامعتبر است')
    }

    const updatedProject = await actions.change(req, Project, req.params.id, {
      title: title.trim(),
      client,
      category,
      status: ['active', 'review', 'done', 'hold', 'cancelled'].includes(status) ? status : 'active',
      progress: normalizeProgress(progress),
      startDate: parsedStartDate,
      deadline: parsedDeadline,
      techStack: normalizeTechStack(techStack),
      description: description ? description.trim() : ''
    }, { new: true, runValidators: true })

    if (!updatedProject) return res.status(404).send('پروژه پیدا نشد')

    res.redirect('/sw-admin/projects')
  } catch (err) {
    console.error('Project update error:', err)
    res.status(500).send('خطا در ویرایش پروژه')
  }
})

app.post('/sw-admin/projects/:id/delete' , requireAdminAuth , async (req, res) => {
  try {

    if (!await actions.remove(req, Project, req.params.id)) return res.status(404).send('رکورد پیدا نشد.')
    res.redirect('/sw-admin/projects')
  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در حذف پروژه')
  }
})

app.post('/sw-admin/projects/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { status } = req.body;
    const allowed = ['active', 'review', 'done', 'hold', 'cancelled'];

    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'وضعیت نامعتبر است' });
    }

    const project = await actions.change(req, Project,
      req.params.id,
      { status },
      { new: true }
    );

    if (!project) {
      return res.status(404).json({ success: false, message: 'پروژه پیدا نشد' });
    }

    res.json({ success: true, status: project.status });
  } catch (err) {
    console.error('Project status error:', err);
    res.status(500).json({ success: false, message: 'خطا در تغییر وضعیت پروژه' });
  }
});
// ─────────────────────────────────────────
//  ADMIN — CLIENTS
// ─────────────────────────────────────────

app.get('/sw-admin/clients', requireAdminAuth, async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1)
    const limit = 6
    const skip = (page - 1) * limit

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : ''
    const status = ['active', 'inactive'].includes(req.query.status) ? req.query.status : 'all'

    const filter = {}
    if (status === 'active') filter.isActive = true
    if (status === 'inactive') filter.isActive = false
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [{ name: rx }, { company: rx }, { email: rx }, { phone: rx }]
    }

    const sevenDaysAgo = new Date()
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)

    const [
      clientsCount, activeClientsCount, newClientsThisWeekCount,
      filteredCount, clients, categories
    ] = await Promise.all([
      Client.countDocuments(),
      Client.countDocuments({ isActive: true }),
      Client.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
      Client.countDocuments(filter),
      Client.find(filter)
        .populate('category', 'title slug icon color gradient')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Category.find({ type: 'service', isActive: true }).sort({ order: 1 }).lean()
    ])

    const clientsWithProjects = await Promise.all(
      clients.map(async (client) => {
        const projectsCount = await Project.countDocuments({ client: client._id })
        const lastProject = await Project.findOne({ client: client._id })
          .sort({ createdAt: -1 })
          .select('title')
          .lean()

        return { ...client, projectsCount, projectTitle: lastProject ? lastProject.title : '---' }
      })
    )

    const totalPages = Math.ceil(filteredCount / limit)

    const notices = {
      error: {
        name_required: 'نام مشتری الزامی است',
        email_invalid: 'ایمیل واردشده معتبر نیست',
        email_taken: 'این ایمیل قبلاً برای مشتری دیگری ثبت شده است',
        category_invalid: 'دسته‌بندی انتخاب‌شده معتبر نیست',
        client_missing: 'مشتری پیدا نشد',
        client_has_records: 'این مشتری در پروژه، فاکتور یا محتوای دیگری استفاده شده؛ برای حفظ ارتباط داده‌ها او را غیرفعال کنید',
        save_failed: 'ذخیره اطلاعات مشتری انجام نشد'
      }
    }

    res.render('admin/Clients', {
      clients: clientsWithProjects,
      categories,
      clientsCount,
      activeClientsCount,
      newClientsThisWeekCount,
      filteredCount,
      filters: { q, status },
      currentPage: page,
      totalPages,
      limit,
      startItem: filteredCount === 0 ? 0 : skip + 1,
      endItem: Math.min(skip + limit, filteredCount),
      notice: req.query.error && notices.error[req.query.error]
          ? { type: 'error', message: notices.error[req.query.error] }
          : null
    })
  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در بارگذاری مشتریان')
  }
})







app.post('/sw-admin/clients' , requireAdminAuth , async (req, res) => {
  try {
    const { name, company, email, phone, address, notes, avatar, category } = req.body

    const cleanName = String(name || '').trim()
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!cleanName) return res.redirect('/sw-admin/clients?error=name_required')
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.redirect('/sw-admin/clients?error=email_invalid')
    }
    if (category && (!mongoose.Types.ObjectId.isValid(category) || !await Category.exists({ _id: category, type: 'service', isActive: true }))) {
      return res.redirect('/sw-admin/clients?error=category_invalid')
    }

    await actions.create(req, Client, {
      name: cleanName,
      company: String(company || '').trim(),
      email: cleanEmail || undefined,
      phone: toEnglishDigits(String(phone || '').trim()),
      address: String(address || '').trim(),
      notes: String(notes || '').trim(),
      avatar: avatar || undefined,
      category: category || null
    })

    res.redirect('/sw-admin/clients?success=created')
  } catch (err) {
    console.error(err)
    if (err.code === 11000) return res.redirect('/sw-admin/clients?error=email_taken')
    res.redirect('/sw-admin/clients?error=save_failed')
  }
})



app.post('/sw-admin/clients/:id/delete' , requireAdminAuth , async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.redirect('/sw-admin/clients?error=client_missing')
    const clientId = req.params.id
    const linkedRecords = await Promise.all([
      Project.exists({ client: clientId }),
      Invoice.exists({ client: clientId }),
      Ticket.exists({ client: clientId }),
      Review.exists({ client: clientId }),
      Portfolio.exists({ client: clientId })
    ])
    if (linkedRecords.some(Boolean)) return res.redirect('/sw-admin/clients?error=client_has_records')
    const deleted = await actions.remove(req, Client, req.params.id)
    res.redirect(deleted ? '/sw-admin/clients?success=deleted' : '/sw-admin/clients?error=client_missing')
  } catch (err) {
    res.status(500).send('خطا در حذف مشتری')
  }
})

app.get('/sw-admin/clients/export' , requireAdminAuth , async (req, res) => {
  try {
    const clients = await Client.find()
      .populate('category', 'title')
      .sort({ createdAt: -1 })
      .lean()

    const csvCell = value => {
      let text = value == null ? '' : String(value)
      // Keep spreadsheet apps from treating user-entered text as a formula.
      if (/^[\t\r ]*[=+@-]/.test(text)) text = `'${text}`
      return `"${text.replace(/"/g, '""')}"`
    }
    const rows = [[
      'نام', 'شرکت', 'ایمیل', 'تلفن', 'دسته‌بندی', 'آدرس', 'یادداشت', 'وضعیت', 'تاریخ ثبت'
    ]]
    clients.forEach(client => rows.push([
      client.name,
      client.company,
      client.email,
      client.phone,
      client.category?.title,
      client.address,
      client.notes,
      client.isActive ? 'فعال' : 'غیرفعال',
      client.createdAt ? new Date(client.createdAt).toLocaleDateString('fa-IR') : ''
    ]))
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', "attachment; filename=clients.csv; filename*=UTF-8''clients.csv")

    res.send('\uFEFF' + csv)
  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در خروجی CSV')
  }
})

app.post('/sw-admin/clients/:id/update', requireAdminAuth, async (req, res) => {
  try {
    const { name, company, email, phone, address, notes, category, isActive } = req.body;
    const cleanName = String(name || '').trim()
    const cleanEmail = String(email || '').trim().toLowerCase()

    if (!cleanName) return res.redirect('/sw-admin/clients?error=name_required')
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.redirect('/sw-admin/clients?error=client_missing')
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return res.redirect('/sw-admin/clients?error=email_invalid')
    if (category && (!mongoose.Types.ObjectId.isValid(category) || !await Category.exists({ _id: category, type: 'service', isActive: true }))) {
      return res.redirect('/sw-admin/clients?error=category_invalid')
    }

    const updateData = {
      $set: {
        name: cleanName,
        company: String(company || '').trim(),
        phone: toEnglishDigits(String(phone || '').trim()),
        address: String(address || '').trim(),
        notes: String(notes || '').trim(),
        category: category || null,
        isActive: isActive === 'on'
      }
    }
    if (cleanEmail) updateData.$set.email = cleanEmail
    else updateData.$unset = { email: 1 }

    const client = await actions.change(req, Client, req.params.id, updateData, {
      new: true,
      runValidators: true
    });

    if (!client) return res.redirect('/sw-admin/clients?error=client_missing')

    res.redirect('/sw-admin/clients?success=updated')
  } catch (err) {
    console.error('Edit client error:', err);

    if (err.code === 11000) {
      return res.redirect('/sw-admin/clients?error=email_taken')
    }

    res.redirect('/sw-admin/clients?error=save_failed')
  }
});

// ─────────────────────────────────────────
//  ADMIN — TICKETS
// ─────────────────────────────────────────
app.get('/sw-admin/tickets', requireAdminAuth, async (req, res) => {
  try {
    const [tickets, clients] = await Promise.all([
      Ticket.find().populate('client', 'name').sort({ createdAt: -1 }),
      Client.find({ isActive: true }).select('name company').sort({ name: 1 }).lean()
    ])
    res.render('admin/Tickets', { tickets, clients })
  } catch (err) {
    res.status(500).send('خطا در بارگذاری تیکت‌ها')
  }
})

const patchTicket = (field, allowed, errMsg) => async (req, res) => {
  const wantsJson = (req.get('Accept') || '').includes('application/json')
  try {
    const value = req.body[field]
    if (!allowed.includes(value)) {
      return wantsJson
        ? res.status(400).json({ success: false, message: 'مقدار نامعتبر است' })
        : res.status(400).send('مقدار نامعتبر است')
    }
    const ticket = await actions.change(req, Ticket, req.params.id, { [field]: value }, { new: true })
    if (!ticket) {
      return wantsJson
        ? res.status(404).json({ success: false, message: 'تیکت پیدا نشد' })
        : res.status(404).send('تیکت پیدا نشد')
    }
    if (wantsJson) return res.json({ success: true, [field]: value })
    res.redirect('/sw-admin/tickets')
  } catch (err) {
    console.error(err)
    wantsJson ? res.status(500).json({ success: false, message: errMsg }) : res.status(500).send(errMsg)
  }
}

app.post('/sw-admin/tickets/:id/status', requireAdminAuth, patchTicket('status', ['open', 'pending', 'closed'], 'خطا در تغییر وضعیت تیکت'))
app.post('/sw-admin/tickets/:id/priority', requireAdminAuth, patchTicket('priority', ['urgent', 'medium', 'low'], 'خطا در تغییر اولویت تیکت'))


app.post('/sw-admin/tickets/:id/reply', requireAdminAuth, async (req, res) => {
  try {
    const body = typeof req.body.body === 'string' ? req.body.body.trim() : ''
    if (!body) return res.status(400).json({ success: false, message: 'متن پاسخ نمی‌تواند خالی باشد' })

    const ticket = await Ticket.findById(req.params.id)
    if (!ticket) return res.status(404).json({ success: false, message: 'تیکت پیدا نشد' })

    ticket.messages.push({ sender: 'admin', body })
    if (ticket.status === 'open') ticket.status = 'pending'   // پاسخ داده شد = در حال بررسی
    await actions.save(req, ticket)

    const msg = ticket.messages[ticket.messages.length - 1]
    res.json({
      success: true,
      status: ticket.status,
      message: { sender: msg.sender, body: msg.body, createdAt: msg.createdAt || new Date() }
    })
  } catch (err) {
    console.error('Ticket reply error:', err)
    res.status(500).json({ success: false, message: 'خطا در ارسال پاسخ' })
  }
})
app.post('/sw-admin/tickets', requireAdminAuth, async (req, res) => {
  try {
    const { client, name, email, subject, body, department, priority } = req.body

    if (!subject || !subject.trim() || !body || !body.trim()) {
      return res.redirect('/sw-admin/tickets?error=موضوع و متن تیکت الزامی است')
    }

    let requester = { requesterName: name, requesterEmail: email, requesterPhone: '' }
    let clientId = null

    if (client) {
      const c = await Client.findById(client).lean()
      if (c) {
        clientId = c._id
        requester = { requesterName: c.name, requesterEmail: c.email || '', requesterPhone: c.phone || '' }
      }
    }

    if (!requester.requesterName) {
      return res.redirect('/sw-admin/tickets?error=مشتری یا نام درخواست‌دهنده را مشخص کنید')
    }

    const ticket = await actions.create(req, Ticket, {
      ...requester,
      client: clientId,
      subject: subject.trim(),
      department: department || 'general',
      priority: ['urgent', 'medium', 'low'].includes(priority) ? priority : 'medium',
      status: 'open',
      source: 'admin_created',
      messages: [{ sender: 'admin', body: body.trim() }]
    })

    await Activity.create({
      type: 'ticket_created',
      title: `تیکت جدید برای ${requester.requesterName}`,
      icon: 'bi-ticket-detailed-fill',
      colorVariant: 'warning'
    })

    res.redirect('/sw-admin/tickets?success=تیکت با موفقیت ایجاد شد#' + ticket._id)
  } catch (err) {
    console.error('Ticket create error:', err)
    res.redirect('/sw-admin/tickets?error=خطا در ایجاد تیکت')
  }
})
app.post('/sw-admin/tickets/:id/delete', requireAdminAuth, async (req, res) => {
  try {

    if (!await actions.remove(req, Ticket, req.params.id)) return res.status(404).send('رکورد پیدا نشد.')
    res.redirect('/sw-admin/tickets')
  } catch (err) {
    res.status(500).send('خطا در حذف تیکت')
  }
})

// ─────────────────────────────────────────
//  ADMIN — INVOICES
// ─────────────────────────────────────────
app.post('/sw-admin/invoices/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body
    const allowedStatuses = ['draft', 'sent', 'paid', 'overdue', 'cancelled']

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'وضعیت فاکتور نامعتبر است' })
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'شناسه فاکتور نامعتبر است' })
    }

    // انتقال‌های مجاز (سمت چپ = وضعیت فعلی)
    const flow = {
      draft: ['sent', 'cancelled'],
      sent: ['draft', 'paid', 'cancelled'],
      overdue: ['sent', 'paid', 'cancelled'],
      paid: ['sent'],
      cancelled: ['draft', 'sent']
    }

    const invoice = await Invoice.findById(id)
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'فاکتور پیدا نشد' })
    }

    if (!(flow[invoice.status] || []).includes(status)) {
      return res.status(400).json({ success: false, message: 'این تغییر وضعیت مجاز نیست' })
    }

    invoice.status = status
    if (status === 'paid') invoice.paidAt = new Date()
    await actions.save(req, invoice)

    res.json({ success: true, status: invoice.status })
  } catch (err) {
    console.error('Invoice status error:', err)
    res.status(500).json({ success: false, message: 'خطا در تغییر وضعیت فاکتور' })
  }
})

app.post('/sw-admin/invoices/:id/delete', requireAdminAuth, async (req, res) => {
  try {
    const invoice = await actions.remove(req, Invoice, req.params.id)
    if (!invoice) return res.status(404).send('Invoice not found')
    res.redirect('/sw-admin/invoices')
  } catch (err) {
    console.error('Invoice delete error:', err)
    res.status(500).send('خطا در حذف فاکتور')
  }
})

app.get('/sw-admin/invoices/export/pdf', requireAdminAuth, async (req, res) => {
  let browser

  try {
    const invoices = await Invoice.find()
      .populate('client', 'name company email phone')
      .populate('project', 'title')
      .sort({ createdAt: -1 })
      .lean()

    const invoiceStats = {
      total: invoices.length,
      draft: invoices.filter(inv => inv.status === 'draft').length,
      sent: invoices.filter(inv => inv.status === 'sent').length,
      paid: invoices.filter(inv => inv.status === 'paid').length,
      overdue: invoices.filter(inv => inv.status === 'overdue').length,
      cancelled: invoices.filter(inv => inv.status === 'cancelled').length
    }

    const html = await ejs.renderFile(
      path.join(__dirname, 'views', 'admin', 'invoices-pdf.ejs'),
      {
        title: 'گزارش فاکتورها',
        invoices,
        invoiceStats
      }
    )

    browser = await launchBrowser()

    const page = await browser.newPage()

    await page.setContent(html, {
      waitUntil: 'networkidle0'
    })

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {
        top: '14mm',
        right: '10mm',
        bottom: '14mm',
        left: '10mm'
      }
    })

    await browser.close()
    browser = null

    const fileName = `invoices-${Date.now()}.pdf`

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    res.setHeader('Content-Length', pdfBuffer.length)
    res.setHeader('Cache-Control', 'no-store')
    res.send(pdfBuffer)

  } catch (err) {
    if (browser) {
      await browser.close().catch(() => {})
    }

    console.error('Invoices PDF export error:', err)
    res.status(500).send('خطا در تولید خروجی PDF فاکتورها')
  }
})

app.get('/sw-admin/invoices/:id/pdf', requireAdminAuth, async (req, res) => {
  let browser

  try {
    const { id } = req.params

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).send('شناسه فاکتور نامعتبر است')
    }

    const invoice = await Invoice.findById(id)
      .populate('client')
      .populate('project')
      .lean()

    if (!invoice) {
      return res.status(404).send('فاکتور پیدا نشد')
    }

    const escapeHtml = (value) => {
      return String(value ?? '—')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
    }

    const formatMoney = (value) => {
      const num = Number(value) || 0
      return num.toLocaleString('fa-IR')
    }

    const formatDate = (date) => {
      if (!date) return '—'

      const parsedDate = new Date(date)
      if (Number.isNaN(parsedDate.getTime())) return '—'

      return parsedDate.toLocaleDateString('fa-IR', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      })
    }

    const getClientName = (client) => {
      if (!client) return 'بدون مشتری'
      return escapeHtml(client.company || client.name || 'بدون نام')
    }

    const getProjectTitle = (project) => {
      if (!project) return 'بدون پروژه'
      return escapeHtml(project.title || 'بدون عنوان')
    }

    const getStatusLabel = (status) => {
      const map = {
        draft: 'پیش‌نویس',
        sent: 'ارسال‌شده',
        paid: 'پرداخت‌شده',
        overdue: 'معوق',
        cancelled: 'لغوشده'
      }

      return map[status] || 'نامشخص'
    }

    const buildItemsRows = (items) => {
      if (!Array.isArray(items) || !items.length) {
        return `
          <tr>
            <td>خدمات انجام‌شده</td>
            <td>Û±</td>
            <td>${formatMoney(invoice.total)} تومان</td>
          </tr>
        `
      }

      return items.map(item => {
        const qty = Number(item.quantity) || 1
        const lineTotal = Number(item.total) || (qty * (Number(item.unitPrice) || 0))

        return `
          <tr>
            <td>${escapeHtml(item.description || '—')}</td>
            <td>${qty.toLocaleString('fa-IR')}</td>
            <td>${formatMoney(lineTotal)} تومان</td>
          </tr>
        `
      }).join('')
    }

    const html = `
      <!DOCTYPE html>
      <html lang="fa" dir="rtl">
      <head>
        <meta charset="UTF-8" />
        <style>
          * {
            box-sizing: border-box;
          }

          body {
            margin: 0;
            padding: 32px;
            direction: rtl;
            font-family: Tahoma, Arial, sans-serif;
            color: #0f172a;
            background: #ffffff;
          }

          .invoice-box {
            width: 100%;
            border: 1px solid #e2e8f0;
            border-radius: 18px;
            padding: 28px;
          }

          .header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            border-bottom: 2px solid #e2e8f0;
            padding-bottom: 20px;
            margin-bottom: 24px;
          }

          .brand h1 {
            margin: 0 0 8px;
            font-size: 26px;
            color: #2563eb;
          }

          .brand p {
            margin: 0;
            color: #64748b;
            font-size: 13px;
          }

          .invoice-meta {
            text-align: left;
            direction: rtl;
            font-size: 13px;
            line-height: 1.9;
          }

          .section {
            margin-bottom: 22px;
          }

          .section-title {
            font-size: 15px;
            font-weight: 700;
            margin-bottom: 10px;
            color: #334155;
          }

          .grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 12px;
          }

          .card {
            border: 1px solid #e2e8f0;
            border-radius: 14px;
            padding: 14px;
            background: #f8fafc;
          }

          .row {
            display: flex;
            justify-content: space-between;
            gap: 16px;
            padding: 8px 0;
            border-bottom: 1px dashed #cbd5e1;
            font-size: 13px;
          }

          .row:last-child {
            border-bottom: 0;
          }

          .label {
            color: #64748b;
          }

          .value {
            font-weight: 700;
            color: #0f172a;
          }

          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 10px;
          }

          th {
            background: #eff6ff;
            color: #1d4ed8;
            padding: 12px;
            font-size: 13px;
            text-align: right;
            border: 1px solid #dbeafe;
          }

          td {
            padding: 12px;
            font-size: 13px;
            border: 1px solid #e2e8f0;
          }

          .total-box {
            margin-top: 24px;
            margin-right: auto;
            width: 320px;
            border: 1px solid #dbeafe;
            border-radius: 14px;
            overflow: hidden;
          }

          .total-row {
            display: flex;
            justify-content: space-between;
            padding: 14px 16px;
            background: #eff6ff;
            font-size: 15px;
            font-weight: 800;
            color: #1d4ed8;
          }

          .footer {
            margin-top: 36px;
            padding-top: 18px;
            border-top: 1px solid #e2e8f0;
            color: #64748b;
            font-size: 12px;
            text-align: center;
          }
        </style>
      </head>

      <body>
        <div class="invoice-box">
          <div class="header">
            <div class="brand">
              <h1>فاکتور</h1>
              <p>سیستم مدیریت SoulWeb</p>
            </div>

            <div class="invoice-meta">
              <div><strong>شماره فاکتور:</strong> ${escapeHtml(invoice.invoiceNumber || '—')}</div>
              <div><strong>تاریخ صدور:</strong> ${formatDate(invoice.issueDate || invoice.createdAt)}</div>
              <div><strong>سررسید:</strong> ${formatDate(invoice.dueDate)}</div>
              <div><strong>وضعیت:</strong> ${getStatusLabel(invoice.status)}</div>
            </div>
          </div>

          <div class="section">
            <div class="section-title">اطلاعات فاکتور</div>

            <div class="grid">
              <div class="card">
                <div class="row">
                  <span class="label">مشتری</span>
                  <span class="value">${getClientName(invoice.client)}</span>
                </div>

                <div class="row">
                  <span class="label">پروژه</span>
                  <span class="value">${getProjectTitle(invoice.project)}</span>
                </div>
              </div>

              <div class="card">
                <div class="row">
                  <span class="label">شماره</span>
                  <span class="value">${escapeHtml(invoice.invoiceNumber || '—')}</span>
                </div>

                <div class="row">
                  <span class="label">مبلغ کل</span>
                  <span class="value">${formatMoney(invoice.total)} تومان</span>
                </div>
              </div>
            </div>
          </div>

          <div class="section">
            <div class="section-title">جزئیات</div>

            <table>
              <thead>
                <tr>
                  <th>شرح</th>
                  <th>تعداد</th>
                  <th>مبلغ</th>
                </tr>
              </thead>

              <tbody>
                ${buildItemsRows(invoice.items)}
              </tbody>
            </table>
          </div>

          <div class="total-box">
            <div class="total-row">
              <span>جمع کل</span>
              <span>${formatMoney(invoice.total)} تومان</span>
            </div>
          </div>

          <div class="footer">
            این فاکتور به‌صورت سیستمی تولید شده است.
          </div>
        </div>
      </body>
      </html>
    `

    browser = await launchBrowser()

    const page = await browser.newPage()

    await page.setContent(html, {
      waitUntil: 'networkidle0'
    })

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {
        top: '14mm',
        right: '14mm',
        bottom: '14mm',
        left: '14mm'
      }
    })

    await browser.close()
    browser = null

    const fileName = `invoice-${invoice.invoiceNumber || invoice._id}.pdf`

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    res.setHeader('Content-Length', pdfBuffer.length)

    return res.send(pdfBuffer)
  } catch (err) {
    if (browser) {
      await browser.close().catch(() => {})
    }

    console.error('Invoice PDF Error:', err)
    return res.status(500).send('خطا در ساخت PDF فاکتور')
  }
})

app.get('/sw-admin/invoices', requireAdminAuth, async (req, res) => {
  try {
    const invoices = await Invoice.find()
      .populate('client', 'name company email phone')
      .populate('project', 'title')
      .sort({ createdAt: -1 })
      .lean()

    const clients = await Client.find({ isActive: true })
      .select('name company email')
      .sort({ createdAt: -1 })
      .lean()

    const sumInvoicesByStatus = (status) => {
      return invoices
        .filter(inv => inv.status === status)
        .reduce((sum, inv) => sum + (Number(inv.total) || 0), 0)
    }

    const invoiceStats = {
      total: invoices.length,

      draft: invoices.filter(inv => inv.status === 'draft').length,
      sent: invoices.filter(inv => inv.status === 'sent').length,
      paid: invoices.filter(inv => inv.status === 'paid').length,
      overdue: invoices.filter(inv => inv.status === 'overdue').length,
      cancelled: invoices.filter(inv => inv.status === 'cancelled').length,

      paidAmount: sumInvoicesByStatus('paid'),
      sentAmount: sumInvoicesByStatus('sent'),
      overdueAmount: sumInvoicesByStatus('overdue')
    }

    res.render('admin/Invoices', {
      layout: 'layouts/sw-admin',
      title: 'مدیریت فاکتورها',
      invoices,
      clients,
      invoiceStats
    })
  } catch (err) {
    console.error('Invoices page error:', err)
    res.status(500).send('خطا در دریافت فاکتورها')
  }
})




app.get('/sw-admin/clients/:clientId/projects' , requireAdminAuth , async (req, res) => {
  try {
    const { clientId } = req.params

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({
        message: 'شناسه مشتری معتبر نیست'
      })
    }

    const projects = await Project.find({ client: clientId })
      .select('title status progress deadline')
      .sort({ createdAt: -1 })
      .lean()

    res.json(projects)

  } catch (err) {
    console.error('Client projects fetch error:', err)
    res.status(500).json({
      message: 'خطا در دریافت پروژه‌های مشتری'
    })
  }
})


app.post('/sw-admin/invoices/add' , requireAdminAuth , async (req, res) => {
  try {
    const {
      client,
      project,
      item_desc,
      item_qty,
      item_price,
      issue_date,
      due_date,
      note,
      status
    } = req.body

    if (!client) {
      return res.status(400).send('انتخاب مشتری الزامی است')
    }

    if (!mongoose.Types.ObjectId.isValid(client)) {
      return res.status(400).send('شناسه مشتری معتبر نیست')
    }

    if (project && !mongoose.Types.ObjectId.isValid(project)) {
      return res.status(400).send('شناسه پروژه معتبر نیست')
    }

    const foundClient = await Client.findById(client).lean()

    if (!foundClient) {
      return res.status(404).send('مشتری پیدا نشد')
    }

    let foundProject = null

    if (project) {
      foundProject = await Project.findOne({
        _id: project,
        client
      }).lean()

      if (!foundProject) {
        return res.status(400).send('پروژه انتخاب‌شده متعلق به این مشتری نیست')
      }
    }

    const normalizeArray = (value) => {
      if (Array.isArray(value)) return value
      if (value === undefined || value === null) return []
      return [value]
    }

    const descriptions = normalizeArray(item_desc)
    const quantities = normalizeArray(item_qty)
    const prices = normalizeArray(item_price)

    const parseMoney = (value) => {
      if (value === undefined || value === null) return 0

      const normalized = String(value)
        .replace(/[Û°-Û¹]/g, d => 'Û°Û±Û²Û³Û´ÛµÛ¶Û·Û¸Û¹'.indexOf(d))
        .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .replace(/,/g, '')
        .replace(/،/g, '')
        .trim()

      const num = Number(normalized)

      return Number.isFinite(num) ? num : 0
    }

    const parseQuantity = (value) => {
      const num = parseMoney(value)
      return num > 0 ? num : 1
    }

    const items = descriptions
      .map((desc, index) => {
        const description = String(desc || '').trim()
        const quantity = parseQuantity(quantities[index])
        const unitPrice = parseMoney(prices[index])

        return {
          description,
          quantity,
          unitPrice
        }
      })
      .filter(item => item.description && item.unitPrice > 0)

    if (!items.length) {
      return res.status(400).send('حداقل ÛŒÚ© آیتم معتبر برای فاکتور لازم است')
    }

const moment = require('jalali-moment')

const toEnglishDigits = (str) => {
  if (!str) return str
  const persianDigits = 'Û°Û±Û²Û³Û´ÛµÛ¶Û·Û¸Û¹'
  const arabicDigits  = '٠١٢٣٤٥٦٧٨٩'
  return String(str)
    .replace(/[Û°-Û¹]/g, d => persianDigits.indexOf(d))
    .replace(/[٠-٩]/g, d => arabicDigits.indexOf(d))
}

const normalizeDate = (value) => {
  if (!value) return null

  const cleaned = toEnglishDigits(value).trim()
  const parsed = moment(cleaned, 'jYYYY/jMM/jDD')

  if (!parsed.isValid()) return null

  return parsed.locale('en').toDate()
}

    const generateInvoiceNumber = async () => {
      const count = await Invoice.countDocuments()
      const nextNumber = count + 1001
      return `INV-${nextNumber}`
    }

    let invoiceNumber = await generateInvoiceNumber()

    let exists = await Invoice.exists({ invoiceNumber })

    while (exists) {
      invoiceNumber = `INV-${Date.now()}`
      exists = await Invoice.exists({ invoiceNumber })
    }

const parsedIssueDate = normalizeDate(issue_date)
const parsedDueDate   = normalizeDate(due_date)

if (issue_date && !parsedIssueDate) {
  return res.status(400).send('تاریخ صدور نامعتبر است')
}
if (due_date && !parsedDueDate) {
  return res.status(400).send('تاریخ سررسید نامعتبر است')
}

await actions.create(req, Invoice, {
  invoiceNumber,
  client,
  project: project || null,
  items,
  issueDate: parsedIssueDate || new Date(),
  dueDate: parsedDueDate,
  notes: note ? String(note).trim() : '',
  status: ['draft', 'sent'].includes(status) ? status : 'sent',
  currency: 'IRR',
  createdBy: req.user?._id || undefined
})

    res.redirect('/sw-admin/invoices')

  } catch (err) {
    console.error('Invoice create error:', err)
    res.status(500).send('خطا در ثبت فاکتور')
  }
})


// app.post('/sw-admin/invoices' , requireAdminAuth , async (req, res) => {
//   try {
//     // items از فرم به صورت JSON string میاد
//     const items = JSON.parse(req.body.items || '[]')
//     const lastInvoice = await Invoice.findOne().sort({ createdAt: -1 })
//     const lastNum = lastInvoice
//       ? parseInt(lastInvoice.invoiceNumber.replace('INV-', '')) + 1
//       : 1001

//     await Invoice.create({
//       invoiceNumber: `INV-${lastNum}`,
//       client : req.body.client,
//       project: req.body.project || null,
//       items,
//       tax      : Number(req.body.tax)      || 0,
//       discount : Number(req.body.discount) || 0,
//       dueDate  : req.body.dueDate  || null,
//       notes    : req.body.notes    || '',
//       currency : req.body.currency || 'IRR',
//       createdBy: '000000000000000000000001'
//     })

//     res.redirect('/sw-admin/invoices')
//   } catch (err) {
//     console.error(err)
//     res.status(500).send('خطا در ثبت فاکتور')
//   }
// })

// app.post('/sw-admin/invoices/:id/paid' , requireAdminAuth , async (req, res) => {
//   try {
//     await Invoice.findByIdAndUpdate(req.params.id, {
//       status: 'paid',
//       paidAt: new Date()
//     })

//     const inv = await Invoice.findById(req.params.id)
//     await Activity.create({
//       type        : 'invoice_paid',
//       title       : `فاکتور #${inv.invoiceNumber} پرداخت شد`,
//       icon        : 'bi-receipt-cutoff',
//       colorVariant: 'success',
//       relatedModel: 'Invoice',
//       relatedId   : inv._id
//     })

//     res.redirect('/sw-admin/invoices')
//   } catch (err) {
//     res.status(500).send('خطا')
//   }
// })

// ─────────────────────────────────────────────────────────────
//  PORTFOLIO ROUTES
//  در server.js جایگزین بلوک قبلی portfolio بکن
// ─────────────────────────────────────────────────────────────

// GET — list
app.get('/sw-admin/portfolio' , requireAdminAuth , async (req, res) => {
  try {

    const [items, clients, categories] = await Promise.all([

      // پورتفولیوها
      Portfolio.find()
        .populate('client', 'name company')
        .populate('project', 'title')
        .sort({ order: 1, createdAt: -1 })
        .lean(),

      // لیست مشتری‌ها برای select
      Client.find({ isActive: true })
        .sort({ name: 1 })
        .lean(),

      // دسته‌های مخصوص پورتفولیو
      Category.find({
        type: 'portfolio',
        isActive: true
      })
        .sort({ order: 1 })
        .lean()
    ])

    res.render('admin/Portfolio', {
      items,
      clients,
      categories,
      flash: req.flash ? req.flash() : {}
    })

  } catch (err) {
    console.error('Portfolio Load Error:', err)
    res.status(500).send('خطا در بارگذاری پورتفولیو')
  }
})


// GET — فرم واحد افزودن/ویرایش نمونه کار
// اگر ?id=... ارسال شود یعنی حالت ویرایش، در غیر این‌صورت حالت افزودن جدید
app.get('/sw-admin/portfolio/form', requireAdminAuth, renderPortfolioForm)

async function renderPortfolioForm(req, res) {
  try {

    const id = req.params.id || req.query.id

    if (id && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).send('شناسه نمونه کار معتبر نیست')
    }

    const [clients, categories, foundItem] = await Promise.all([

      // لیست مشتری‌ها برای select
      Client.find({ isActive: true })
        .sort({ name: 1 })
        .lean(),

      // دسته‌های مخصوص پورتفولیو
      Category.find({
        type: 'portfolio',
        isActive: true
      })
        .sort({ order: 1 })
        .lean(),

      // اگر id ارسال شده بود، نمونه کار مربوطه را بخوان؛ وگرنه null
      id
        ? Portfolio.findById(id)
            .populate('client', 'name company')
            .populate('project', 'title')
            .lean()
        : Promise.resolve(null)
    ])

    // اگر id ارسال شده بود ولی آیتمی پیدا نشد → خطای Û´Û°Û´
    if (id && !foundItem) {
      return res.status(404).send('نمونه کار مورد نظر پیدا نشد')
    }

    // شیء پیش‌فرض/خالی برای حالت «افزودن جدید» تا EJS با مقدار undefined خطا ندهد
    const emptyItem = {
      _id            : null,
      title          : '',
      description    : '',
      coverImage     : '',
      category       : '',
      techStack      : [],
      liveUrl        : '',
      client         : null,
      isFeatured     : false,
      isPublished    : false,
      views          : 0,
      seoKeywords    : '',
      metaDescription: ''
    }

    res.render('admin/portfolio-form', {
      item     : foundItem || emptyItem,
      isEdit   : !!foundItem,
      clients,
      categories,
      flash    : req.flash ? req.flash() : {}
    })

  } catch (err) {
    console.error('Portfolio Form Page Error:', err)
    res.status(500).send('خطا در بارگذاری فرم نمونه کار')
  }
}


// POST — create new
app.post('/sw-admin/portfolio' , requireAdminAuth , coverUpload(upload, 5, renderPortfolioForm), async (req, res) => {
  try {
    const {
      title, description, category,
      techStack, liveUrl, client, isFeatured, publish,
      seoKeywords, metaDescription
    } = req.body

    const coverImage = updatedCover(req, 'portfolio', '')
    if (!coverImage) {
      res.locals.uploadError = 'تصویر شاخص نمونه‌کار را انتخاب کنید.'
      return renderPortfolioForm(req, res.status(400))
    }

    // techStack از چک‌باکس‌های name="techStack[]" به صورت آرایه ارسال می‌شود
    // برای سازگاری، حالت رشته جدا‌شده با کاما نیز پشتیبانی می‌شود
    const techStackArr = Array.isArray(techStack)
      ? techStack.map(t => t.trim()).filter(Boolean)
      : (techStack ? techStack.split(',').map(t => t.trim()).filter(Boolean) : [])

    await actions.create(req, Portfolio, {
      title          : (title || '').trim(),
      description    : description || '',
      coverImage     : coverImage,
      coverImageAlt  : req.body.coverImageAlt || '',
      category       : category || 'web',
      techStack      : techStackArr,
      liveUrl        : liveUrl || '',
      client         : client || null,
      isFeatured     : isFeatured === 'on',
      isPublished    : publish === '1',
      seoKeywords    : (seoKeywords || '').trim(),
      metaDescription: (metaDescription || '').trim(),
      order          : await Portfolio.countDocuments()
    })

    await Activity.create({
      type        : 'project_created',
      title       : `نمونه کار «${(title || '').trim()}» به پورتفولیو اضافه شد`,
      icon        : 'bi-collection-fill',
      colorVariant: 'accent'
    })

    res.redirect('/sw-admin/portfolio')
  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در ثبت نمونه کار')
  }
})

app.post('/sw-admin/portfolio/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { isPublished } = req.body

    if (typeof isPublished !== 'boolean') {
      return res.status(400).json({ success: false, message: 'مقدار نامعتبر است' })
    }

    const item = await actions.change(req, Portfolio, req.params.id, { isPublished }, { new: true })

    if (!item) {
      return res.status(404).json({ success: false, message: 'نمونه کار پیدا نشد' })
    }

    res.json({ success: true, isPublished: item.isPublished })
  } catch (err) {
    console.error('Portfolio status error:', err)
    res.status(500).json({ success: false, message: 'خطا در تغییر وضعیت نمونه کار' })
  }
})

// POST — update existing
app.post('/sw-admin/portfolio/:id/update' , requireAdminAuth , coverUpload(upload, 5, renderPortfolioForm), async (req, res) => {

  try {

    const portfolio = await Portfolio.findById(req.params.id)

    if(!portfolio){
      return res.status(404).send('پروژه پیدا نشد')
    }

    const {
      title, description, category,
      techStack, liveUrl, client, isFeatured, publish,
      seoKeywords, metaDescription
    } = req.body

    const coverImage = updatedCover(req, 'portfolio', portfolio.coverImage)
    if (!coverImage) {
      res.locals.uploadError = 'تصویر شاخص نمونه‌کار را انتخاب کنید.'
      return renderPortfolioForm(req, res.status(400))
    }

    // techStack از چک‌باکس‌های name="techStack[]" به صورت آرایه ارسال می‌شود
    // برای سازگاری، حالت رشته جدا‌شده با کاما نیز پشتیبانی می‌شود
    const techStackArr = Array.isArray(techStack)
      ? techStack.map(t => t.trim()).filter(Boolean)
      : (techStack ? techStack.split(',').map(t=>t.trim()).filter(Boolean) : [])

    portfolio.title = (title || '').trim()
    portfolio.description = description || ''
    portfolio.coverImage = coverImage
    portfolio.coverImageAlt = req.body.coverImageAlt || ''
    portfolio.category = category || 'web'
    portfolio.techStack = techStackArr
    portfolio.liveUrl = liveUrl || ''
    portfolio.client = client || null
    portfolio.isFeatured = isFeatured === 'on'
    portfolio.isPublished = publish === '1'
    portfolio.seoKeywords = (seoKeywords || '').trim()
    portfolio.metaDescription = (metaDescription || '').trim()

    await actions.save(req, portfolio)

    res.redirect('/sw-admin/portfolio')

  } catch(err){
    console.error(err)
    res.status(500).send('خطا در ویرایش')
  }

})


// POST — publish (toggle draft → published)
app.post('/sw-admin/portfolio/:id/publish' , requireAdminAuth ,  async (req, res) => {
  try {
    if (!await actions.change(req, Portfolio, req.params.id, { isPublished: true })) return res.status(404).send('نمونه‌کار پیدا نشد.')
    res.redirect('/sw-admin/portfolio')
  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در انتشار')
  }
})

// POST — delete
app.post('/sw-admin/portfolio/:id/delete' , requireAdminAuth , async (req, res) => {
  try {

    if (!await actions.remove(req, Portfolio, req.params.id)) return res.status(404).send('رکورد پیدا نشد.')
    res.redirect('/sw-admin/portfolio')
  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در حذف نمونه کار')
  }
})

// ─────────────────────────────────────────
//  ADMIN — PACKAGES
// ─────────────────────────────────────────
app.get('/sw-admin/packages' , requireAdminAuth , async (req, res) => {
  try {
    // همه پکیج‌ها را بر اساس فیلد order مرتب می‌کنیم (مثل ترتیب پایه/اقتصادی/حرفه‌ای/سازمانی)
    const packages = await Package.find().sort({ order: 1, createdAt: 1 });
 
    // تعداد پکیج‌های فعال
    const activeCount = packages.filter(p => p.isActive).length;
 
    // پرفروش‌ترین پکیج (بر اساس فیلد sales)
    let bestSeller = null;
    if (packages.length > 0) {
      bestSeller = packages.reduce((max, p) => (p.sales > (max ? max.sales : -1) ? p : max), null);
    }
 
    // مجموع خرید این ماه و درآمد پکیج‌ها فعلاً چون مدل سفارش/خرید جداگانه‌ای نداریم صفر است
    const monthlyPurchases = 0;
    const totalRevenue = 0;
 
    res.render('admin/Packages', {
      packages,
      stats: {
        activeCount,
        monthlyPurchases,
        bestSellerName: bestSeller ? bestSeller.name : '—',
        totalRevenue
      }
    });
  } catch (err) {
    console.error('خطا در دریافت پکیج‌ها:', err);
    res.status(500).send('خطا در بارگذاری صفحه پکیج‌ها');
  }
});

app.post('/sw-admin/packages' , requireAdminAuth , async (req, res) => {
  try {
    const { name, description, price, currency,
            duration, features, category, isFeatured } = req.body
    const slug = name
      .replace(/\s+/g, '-')
      .replace(/[^\u0600-\u06FFa-zA-Z0-9-]/g, '')
      + '-' + Date.now()

    await actions.create(req, Package, {
      name, description, price: Number(price), currency, duration, slug,
      features   : features ? features.split('\n').map(f => f.trim()).filter(Boolean) : [],
      category   : category   || 'web',
      isFeatured : isFeatured === 'on'
    })
    res.redirect('/sw-admin/packages')
  } catch (err) {
    res.status(500).send('خطا در ثبت پکیج')
  }
})

// ─────────────────────────────────────────
//  ADMIN — REVIEWS
// ─────────────────────────────────────────
app.get('/sw-admin/reviews' , requireAdminAuth , async (req, res) => {
  try {
    const reviews = await Review.find()
      .populate('client',  'name')
      .populate('project', 'title')
      .sort({ createdAt: -1 })
    res.render('admin/Reviews', { reviews })
  } catch (err) {
    res.status(500).send('خطا در بارگذاری نظرات')
  }
})

app.post('/sw-admin/reviews/save', requireAdminAuth, async (req, res) => {
  try {
    const { id, name, company, text } = req.body
    const rating = Number(req.body.rating)
    if (!String(name || '').trim() || !String(text || '').trim() || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).send('نام، متن نظر و امتیاز معتبر لازم است')
    }
    let client = await Client.findOne({ name: String(name).trim(), company: String(company || '').trim() })
    if (!client) client = await Client.create({ name: String(name).trim(), company: String(company || '').trim() })
    const isPublished = req.body.isPublished === 'on'
    const values = { client: client._id, authorName: client.name, authorRole: String(company || '').trim(), text: String(text).trim(), rating, isApproved: isPublished, isPublished }
    if (id) {
      const review = await actions.change(req, Review, id, values, { new: true, runValidators: true })
      if (!review) return res.status(404).send('نظر پیدا نشد')
    } else {
      await actions.create(req, Review, values)
    }
    res.redirect('/sw-admin/reviews')
  } catch (err) {
    console.error('Review save error:', err)
    res.status(500).send('خطا در ذخیره نظر')
  }
})
app.post('/sw-admin/reviews/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const update = {}
    if (typeof req.body.isApproved === 'boolean') update.isApproved = req.body.isApproved
    if (typeof req.body.isPublished === 'boolean') update.isPublished = req.body.isPublished

    if (!Object.keys(update).length) {
      return res.status(400).json({ success: false, message: 'مقدار نامعتبر است' })
    }

    // نظر تأییدنشده در سایت نمایش داده نمی‌شود
    if (update.isApproved === false) update.isPublished = false
    if (update.isPublished === true) update.isApproved = true

    const review = await actions.change(req, Review, req.params.id, update, { new: true })

    if (!review) {
      return res.status(404).json({ success: false, message: 'نظر پیدا نشد' })
    }

    res.json({ success: true, isApproved: review.isApproved, isPublished: review.isPublished })
  } catch (err) {
    console.error('Review status error:', err)
    res.status(500).json({ success: false, message: 'خطا در تغییر وضعیت نظر' })
  }
})


app.post('/sw-admin/reviews/:id/delete', requireAdminAuth, async (req, res) => {
  try {

    if (!await actions.remove(req, Review, req.params.id)) return res.status(404).send('رکورد پیدا نشد.')
    res.redirect('/sw-admin/reviews')
  } catch (err) {
    res.status(500).send('خطا')
  }
})

// ─────────────────────────────────────────
//  ADMIN — BLOG
// ─────────────────────────────────────────
const slugifyBlogPost = value => String(value || '')
  .normalize('NFKC')
  .trim()
  .toLowerCase()
  .replace(/[\s_]+/g, '-')
  .replace(/[^\p{L}\p{N}-]+/gu, '')
  .replace(/-+/g, '-')
  .replace(/^-|-$/g, '')

async function uniqueBlogPostSlug(value, excludeId) {
  const base = slugifyBlogPost(value) || `article-${Date.now()}`
  let candidate = base
  let suffix = 2
  const query = slug => ({ slug, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })
  while (await BlogPost.exists(query(candidate))) candidate = `${base}-${suffix++}`
  return candidate
}

function normalizeBlogTags(value) {
  const values = Array.isArray(value) ? value : (value == null || value === '' ? [] : [value])
  return [...new Set(values.map(tag => String(tag || '').trim()).filter(Boolean))]
}

function hasBlogBodyContent(value) {
  const html = String(value || '')
  const text = html.replace(/<img\b[^>]*>/gi, ' image ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return Boolean(text)
}

function parseBlogReadingTime(value) {
  const clean = toEnglishDigits(String(value || '').trim())
  if (!clean) return undefined
  const minutes = Number.parseInt(clean, 10)
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 999 ? minutes : null
}

async function resolveBlogAuthorName(value) {
  const clean = String(value || '').trim()
  if (!clean) return ''
  let author = null
  if (mongoose.Types.ObjectId.isValid(clean)) author = await User.findById(clean).select('name').lean()
  if (!author) author = await User.findOne({ name: clean }).select('name').lean()
  return author?.name || ''
}

function coverUpload(parser, maxMiB, renderForm) {
  const parse = parser.single('coverImage')
  return (req, res, next) => parse(req, res, async err => {
    try {
      const url = req.body?.coverImage
      const tooLarge = err?.code === 'LIMIT_FILE_SIZE' || (!err && !req.file &&
        typeof url === 'string' && url.startsWith('/uploads/') &&
        await Media.exists({ url, size: { $gte: maxMiB * 1024 * 1024 } }))
      if (!err && !tooLarge) return next()
      res.locals.uploadError = tooLarge
        ? 'حجم تصویر باید کمتر از ' + maxMiB.toLocaleString('fa-IR') + ' مگابایت باشد.'
        : 'بارگذاری انجام نشد. یک فایل تصویری انتخاب کنید و دوباره تلاش کنید.'
      return await renderForm(req, res.status(400))
    } catch (error) {
      return next(error)
    }
  })
}

function updatedCover(req, directory, current) {
  if (req.file) return '/uploads/' + directory + '/' + req.file.filename
  if (req.body.coverImage) return req.body.coverImage
  return req.body.removeCoverImage === '1' ? '' : current
}

async function rejectBlogForm(req, res, status, message) {
  if (req.file?.path) await fs.promises.unlink(req.file.path).catch(() => {})
  return res.status(status).send(message)
}

app.get('/sw-admin/blog' , requireAdminAuth , async (req, res) => {
  try {
    const rawPosts = await BlogPost.find().sort({ createdAt: -1 }).lean()
    const legacyAuthorIds = rawPosts
      .map(post => String(post.author || ''))
      .filter(author => mongoose.Types.ObjectId.isValid(author))
    const authors = legacyAuthorIds.length
      ? await User.find({ _id: { $in: legacyAuthorIds } }).select('name').lean()
      : []
    const authorNames = new Map(authors.map(author => [String(author._id), author.name]))
    const posts = rawPosts.map(post => {
      const authorValue = typeof post.author === 'object' ? post.author?.name : post.author
      return { ...post, authorName: authorNames.get(String(authorValue || '')) || authorValue || '' }
    })
    const notices = {
      error: { save_failed: 'ذخیره مقاله انجام نشد', slug_taken: 'این نامک قبلاً استفاده شده است' }
    }
    const notice = req.query.error && notices.error[req.query.error]
        ? { type: 'error', message: notices.error[req.query.error] }
        : null
    res.render('admin/Blog', { posts, notice })
  } catch (err) {
    console.error('Blog page error:', err)
    res.status(500).send('خطا در بارگذاری وبلاگ')
  }
})

app.post('/sw-admin/blog/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { status } = req.body

    if (!['published', 'draft'].includes(status)) {
      return res.status(400).json({ success: false, message: 'وضعیت نامعتبر است' })
    }

    const post = await BlogPost.findById(req.params.id)
    if (!post) {
      return res.status(404).json({ success: false, message: 'مقاله پیدا نشد' })
    }

    post.status = status
    await actions.save(req, post)

    res.json({ success: true, status: post.status })
  } catch (err) {
    console.error('Blog status error:', err)
    res.status(500).json({ success: false, message: 'خطا در تغییر وضعیت مقاله' })
  }
})

app.post('/sw-admin/blog/:id/delete' , requireAdminAuth , async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).send('شناسه مقاله معتبر نیست')
    const post = await actions.remove(req, BlogPost, req.params.id)
    if (!post) return res.status(404).send('مقاله پیدا نشد')
    res.redirect('/sw-admin/blog?success=deleted')
  } catch (err) {
    console.error('Blog delete error:', err)
    res.status(500).send('خطا')
  }
})

// ─────────────────────────────────────────
//  ADMIN — TASKS (AJAX-friendly)
// ─────────────────────────────────────────
function taskScope(req, res) {
  return res.locals.manageAccounts ? {} : { assignedTo: req.session.user.id }
}

function availableTaskAssignees(res) {
  return res.locals.manageAccounts
    ? User.find({ isActive: true }).select('name email').sort({ name: 1 }).lean()
    : []
}

app.get('/sw-admin/tasks' , requireAdminAuth , async (req, res) => {
  try {
    const [tasks, taskAssignees, projects] = await Promise.all([
      Task.find(taskScope(req, res)).populate('assignedTo', 'name').populate('project', 'title').sort({ createdAt: -1 }),
      availableTaskAssignees(res),
      Project.find({ status: { $ne: 'cancelled' } }).select('title').sort({ createdAt: -1 }).lean()
    ])
    res.render('admin/Tasks', { tasks, projects, taskAssignees, taskUserId: req.session.user.id })
  } catch (err) {
    res.status(500).send('خطا')
  }
})

app.post('/sw-admin/tasks', requireAdminAuth, async (req, res) => {
  const wantsJson = (req.get('Accept') || '').includes('application/json')
  const respondError = (status, message) => wantsJson
    ? res.status(status).json({ success: false, message })
    : res.status(status).send(message)

  try {
    const { title, priority, dueDate, project } = req.body
    const cleanTitle = typeof title === 'string' ? title.trim() : ''
    const creator = req.session.user.id
    const assignedTo = req.body.assignedTo ?? creator
    if (!res.locals.manageAccounts && assignedTo !== creator) return respondError(403, 'ارجاع وظیفه به دیگران فقط برای مدیر مجاز است')

    if (!cleanTitle) return respondError(400, 'عنوان وظیفه الزامی است')
    if (cleanTitle.length > 140) return respondError(400, 'عنوان وظیفه نباید بیشتر از ۱۴۰ نویسه باشد')
    if (typeof assignedTo !== 'string' || !mongoose.isObjectIdOrHexString(assignedTo) ||
        !await User.exists({ _id: assignedTo, isActive: true })) return respondError(400, 'مسئول انتخاب‌شده معتبر نیست')

    let parsedDueDate = null
    if (typeof dueDate === 'string' && dueDate.trim()) {
      const normalizedDueDate = toEnglishDigits(dueDate.trim())
      if (/^\d{4}-\d{2}-\d{2}$/.test(normalizedDueDate)) {
        const [year, month, day] = normalizedDueDate.split('-').map(Number)
        parsedDueDate = new Date(Date.UTC(year, month - 1, day, 12))
        if (parsedDueDate.getUTCFullYear() !== year || parsedDueDate.getUTCMonth() !== month - 1 || parsedDueDate.getUTCDate() !== day) {
          parsedDueDate = null
        }
      } else {
        const jalaliDueDate = moment(normalizedDueDate, 'jYYYY/jMM/jDD', true)
        if (jalaliDueDate.isValid() && jalaliDueDate.format('jYYYY/jMM/jDD') === normalizedDueDate) {
          parsedDueDate = jalaliDueDate.locale('en').toDate()
        }
      }
      if (!parsedDueDate || Number.isNaN(parsedDueDate.getTime())) return respondError(400, 'تاریخ موعد معتبر نیست')
    }

    let projectId = null
    if (project) {
      if (!mongoose.Types.ObjectId.isValid(project)) return respondError(400, 'پروژه انتخاب‌شده معتبر نیست')
      const foundProject = await Project.exists({ _id: project, status: { $ne: 'cancelled' } })
      if (!foundProject) return respondError(400, 'پروژه انتخاب‌شده پیدا نشد')
      projectId = project
    }

    const task = await actions.create(req, Task, {
      title: cleanTitle,
      priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
      dueDate: parsedDueDate,
      project: projectId,
      assignedTo,
      createdBy: creator
    })

    if (wantsJson) {
      return res.json({
        success: true,
        task: {
          _id: task._id,
          title: task.title,
          priority: task.priority,
          dueDate: task.dueDate,
          isDone: false
        }
      })
    }

    res.redirect(req.get('Referer') || '/sw-admin/tasks')
  } catch (err) {
    console.error('Task create error:', err)
    respondError(500, 'خطا در ثبت وظیفه؛ لطفاً دوباره تلاش کنید')
  }
})

// toggle done — returns JSON for fetch calls from dashboard
app.post('/sw-admin/tasks/:id/toggle' , requireAdminAuth , async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'شناسه وظیفه معتبر نیست' })
    const task   = await Task.findOne({ _id: req.params.id, ...taskScope(req, res) })
    if (!task) return res.status(404).json({ success: false, message: 'وظیفه پیدا نشد' })
    task.isDone  = !task.isDone
    task.doneAt  = task.isDone ? new Date() : null
    await actions.save(req, task)
    res.json({ success: true, isDone: task.isDone })
  } catch (err) {
    res.status(500).json({ success: false })
  }
})

app.post('/sw-admin/tasks/:id/delete' , requireAdminAuth , async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).send('شناسه وظیفه معتبر نیست')
    const deleted = await actions.remove(req, Task, req.params.id, taskScope(req, res))
    if (!deleted) return res.status(404).send('وظیفه پیدا نشد')
    res.redirect(req.get('Referer') || '/sw-admin')
  } catch (err) {
    res.status(500).send('خطا')
  }
})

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
    res.status(500).send('خطا در بارگذاری گزارش‌ها')
  }
})

// ─────────────────────────────────────────
//  ADMIN — TEAM MEMBERS
// ─────────────────────────────────────────
const teamPath = '/sw-admin/team'
app.use(teamPath, requireAdminAuth, async (req, res, next) => {
  req.session.teamToken ||= randomUUID()
  if (req.method === 'POST' && req.body?.token !== req.session.teamToken) {
    return res.status(403).send('فرم منقضی شده است. صفحه را دوباره باز کنید.')
  }
  res.locals.teamToken = req.session.teamToken
  res.locals.safeImage = TeamMember.safeImage
  next()
})

app.get(teamPath, async (req, res) => {
  res.render('admin/Team', { members: await TeamMember.ordered().lean() })
})

async function renderTeamForm(res, member, error = '', imageInput = '', removeImage = false) {
  return res.render('admin/team-form', { member, error, imageInput, removeImage })
}

app.get(teamPath + '/new', async (req, res) => {
  const last = await TeamMember.findOne({ removed: { $ne: true } }).sort({ order: -1 }).select('order').lean()
  const order = Math.min((last?.order ?? -1) + 1, Number.MAX_SAFE_INTEGER)
  return renderTeamForm(res, { published: true, order, skills: [], contacts: [] })
})

app.use(teamPath + '/:memberId', async (req, res, next) => {
  const id = req.params.memberId
  if (mongoose.isObjectIdOrHexString(id)) {
    req.teamMember = await TeamMember.findOne({ _id: id, removed: { $ne: true } })
  }
  if (!req.teamMember) return res.status(404).send('عضو تیم پیدا نشد.')
  next()
})

app.get(teamPath + '/:memberId/edit', (req, res) => renderTeamForm(res, req.teamMember))

function teamFields(body) {
  const scalar = value => {
    if (value == null) return ''
    if (typeof value !== 'string') throw new Error('ساختار ورودی معتبر نیست.')
    return value.trim()
  }
  const rows = value => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > 20) throw new Error('در هر بخش حداکثر ۲۰ ردیف مجاز است.')
    return value.map(scalar)
  }
  const titles = rows(body.contactTitle), icons = rows(body.contactIcon), values = rows(body.contactValue)
  if (titles.length !== icons.length || titles.length !== values.length) throw new Error('اطلاعات راه ارتباطی ناقص است.')
  const contacts = titles.map((title, i) => ({ title, icon: icons[i], value: values[i] }))
  return {
    name: scalar(body.name), position: scalar(body.position), bio: scalar(body.bio),
    image: scalar(body.image), published: body.published === 'on', order: scalar(body.order),
    skills: rows(body.skills).filter(Boolean),
    contacts: contacts.filter(c => c.title || c.icon || c.value)
  }
}

async function saveTeamMember(req, res) {
  const member = req.teamMember || new TeamMember()
  let fields
  try {
    fields = teamFields(req.body)
  } catch (err) {
    return res.status(422).send(err.message)
  }
  const removeImage = req.body.removeImage === 'on'
  const draft = { ...member.toObject(), ...fields, _id: req.teamMember?._id, image: member.image }
  const invalid = message => renderTeamForm(res.status(422), draft, message, fields.image, removeImage)
  if (fields.image && (fields.image.length > 2048 || TeamMember.safeImage(fields.image) !== fields.image || fields.image.startsWith('data:'))) {
    return invalid('برای تصویر، نشانی وب یا مسیر تصویر در سایت را وارد کنید.')
  }
  if (!/^\d+$/.test(fields.order) || !Number.isSafeInteger(Number(fields.order))) {
    return invalid('ترتیب نمایش باید یک عدد صحیح نامنفی باشد.')
  }
  member.set({ ...fields, image: fields.image || (removeImage ? '' : member.image) })
  try {
    await actions.save(req, member)
  } catch (err) {
    if (err.name !== 'ValidationError') throw err
    const error = 'نام و سمت، طول فیلدها و اطلاعات راه‌های ارتباطی را بررسی کنید. هر راه ارتباطی به عنوان، نام آیکون معتبر و مقدار نیاز دارد.'
    return invalid(error)
  }
  res.redirect(303, teamPath)
}

app.post(teamPath, saveTeamMember)
app.post(teamPath + '/:memberId/update', saveTeamMember)
app.post(teamPath + '/:memberId/delete', async (req, res) => {
  if (!await actions.removeMember(req, req.teamMember)) return res.status(409).send('عضو تیم تغییر کرده است.')
  res.redirect(303, teamPath)
})

//  ADMIN — SETTINGS
app.get('/sw-admin/settings' , requireAdminAuth , async (req, res) => {
  try {
    if (req.query.tab === 'team') return res.redirect('/sw-admin/team')
    const setting = (await Setting.findOne()) || (await Setting.create({}))
    const me = await User.findById(req.session.user.id).select('name email role').lean()
    if (res.locals.manageAccounts) req.session.accountToken ||= randomUUID()
    const accounts = res.locals.manageAccounts
      ? await User.find().select('name email role').sort({ name: 1, _id: 1 }).lean()
      : []
    res.render('admin/Settings', { setting, me, accounts, accessPages, accountToken: req.session.accountToken })
  } catch (err) {
    res.status(500).send('خطا در بارگذاری تنظیمات')
  }
})

app.post('/sw-admin/settings/accounts', requireAdminAuth, async (req, res) => {
  const finish = (key, message) => res.redirect('/sw-admin/settings?tab=accounts&' + key + '=' + encodeURIComponent(message))
  const { name, email, password, permissions, token } = req.body
  if (!res.locals.manageAccounts || !token || token !== req.session.accountToken) return res.sendStatus(403)
  if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' ||
      password.length < 8 || Buffer.byteLength(password) > 72) return finish('error', 'نام، ایمیل و رمز عبور معتبر وارد کنید.')
  const grants = {}
  for (const page of Object.keys(accessPages)) {
    const level = permissions?.[page]
    if (level === 'edit' || level === 'view') grants[page] = level
  }
  if (!Object.keys(grants).length) return finish('error', 'برای حداقل یک صفحه دسترسی انتخاب کنید.')
  try {
    await User.create({ name, email, password, role: 'editor', permissions: grants })
    req.actionNotice = { message: 'حساب عضو تیم ساخته شد.' }
    return finish('success', 'حساب عضو تیم ساخته شد.')
  } catch (err) {
    return finish('error', err.code === 11000 ? 'این ایمیل قبلاً ثبت شده است.' : 'ساخت حساب انجام نشد.')
  }
})

app.post('/sw-admin/settings/accounts/:id/delete', requireAdminAuth, async (req, res) => {
  const token = req.body?.token
  if (!res.locals.manageAccounts || !token || token !== req.session.accountToken) return res.sendStatus(403)
  const finish = (key, message) => res.redirect('/sw-admin/settings?tab=accounts&' + key + '=' + encodeURIComponent(message))
  const id = req.params.id
  if (!mongoose.isObjectIdOrHexString(id)) return finish('error', 'شناسهٔ حساب نامعتبر است.')
  if (id.toLowerCase() === String(req.session.user.id)) return finish('error', 'حساب فعلی شما قابل حذف نیست.')
  try {
    const result = await User.deleteOne({ _id: id })
    if (!result.deletedCount) return finish('error', 'حساب پیدا نشد.')
    req.actionNotice = { message: 'حساب کاربری حذف شد.' }
    return finish('success', 'حساب کاربری حذف شد.')
  } catch (err) {
    return finish('error', 'حذف حساب انجام نشد.')
  }
})

// Site banners: uploads are appended atomically; each banner can be removed separately.
const bannerDirectory = uploadStorage.directory('banners')
const bannerPages = ['about', 'home', 'services', 'contact']
const bannerTypes = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }
const bannerUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => fs.mkdir(bannerDirectory, { recursive: true }, err => cb(err, bannerDirectory)),
    filename: (req, file, cb) => cb(null, require('node:crypto').randomUUID() + bannerTypes[file.mimetype])
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 1, fieldSize: 100 },
  fileFilter: (req, file, cb) => cb(bannerTypes[file.mimetype] ? null : new Error('INVALID_IMAGE'), !!bannerTypes[file.mimetype])
}).array('banners', 10)

function bannerRedirect(res, type, message) {
  return res.redirect('/sw-admin/settings?tab=site&' + type + '=' + encodeURIComponent(message))
}

async function removeBannerFiles(files) {
  await Promise.all(files.map(async file => {
    try { await fs.promises.unlink(file.path) }
    catch (err) { if (err.code !== 'ENOENT') console.error('Banner file cleanup failed:', err.code) }
  }))
}

async function validBannerImage(file) {
  const handle = await fs.promises.open(file.path, 'r')
  try {
    const header = Buffer.alloc(12)
    const { bytesRead } = await handle.read(header, 0, 12, 0)
    if (bytesRead < 12) return false
    if (file.mimetype === 'image/png') return header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    if (file.mimetype === 'image/jpeg') return header[0] === 255 && header[1] === 216 && header[2] === 255
    if (file.mimetype === 'image/gif') return ['GIF87a', 'GIF89a'].includes(header.toString('ascii', 0, 6))
    return file.mimetype === 'image/webp' && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
  } finally { await handle.close() }
}

app.post('/sw-admin/settings/banners', requireAdminAuth, (req, res) => {
  bannerUpload(req, res, async err => {
    const files = req.files || []
    if (err) {
      await removeBannerFiles(files)
      return bannerRedirect(res, 'error', 'آپلود انجام نشد؛ حداکثر ۱۰ تصویر JPG، PNG، WebP یا GIF و هر فایل تا ۵ مگابایت مجاز است.')
    }
    if (!files.length) return bannerRedirect(res, 'error', 'حداقل یک تصویر انتخاب کنید.')
    const page = req.body.page === undefined ? 'about' : req.body.page
    if (!bannerPages.includes(page)) {
      await removeBannerFiles(files)
      return bannerRedirect(res, 'error', 'صفحهٔ مقصد بنر نامعتبر است.')
    }
    try {
      const valid = await Promise.all(files.map(validBannerImage))
      if (valid.some(value => !value)) {
        await removeBannerFiles(files)
        return bannerRedirect(res, 'error', 'محتوای یکی از فایل‌ها با نوع تصویر مطابقت ندارد؛ هیچ بنری اضافه نشد.')
      }
      await Setting.findOneAndUpdate({}, {
        $push: { banners: { $each: files.map(file => ({ url: '/uploads/banners/' + file.filename, name: file.originalname, page })) } }
      }, { upsert: true, runValidators: true })
      return bannerRedirect(res, 'success', 'بنرها با موفقیت اضافه شدند.')
    } catch (error) {
      await removeBannerFiles(files)
      return bannerRedirect(res, 'error', 'ذخیره بنرها انجام نشد؛ دوباره تلاش کنید.')
    }
  })
})

app.post('/sw-admin/settings/banners/:id/page', requireAdminAuth, async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id) || !bannerPages.includes(req.body.page)) {
    return bannerRedirect(res, 'error', 'بنر یا صفحهٔ مقصد نامعتبر است.')
  }
  try {
    const setting = await Setting.findOneAndUpdate(
      { 'banners._id': req.params.id }, { $set: { 'banners.$.page': req.body.page } }, { runValidators: true }
    )
    return bannerRedirect(res, setting ? 'success' : 'error', setting ? 'صفحهٔ نمایش بنر ذخیره شد.' : 'بنر پیدا نشد.')
  } catch (err) {
    return bannerRedirect(res, 'error', 'ذخیره صفحهٔ نمایش بنر انجام نشد.')
  }
})

app.post('/sw-admin/settings/banners/:id/delete', requireAdminAuth, async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return bannerRedirect(res, 'error', 'بنر نامعتبر است.')
  try {
    const previous = await Setting.findOneAndUpdate(
      { 'banners._id': req.params.id }, { $pull: { banners: { _id: req.params.id } } }, { new: false }
    )
    const banner = previous && previous.banners.find(item => String(item._id) === req.params.id)
    if (!banner) return bannerRedirect(res, 'error', 'بنر پیدا نشد یا قبلاً حذف شده است.')
    if (/^\/uploads\/banners\/[a-f\d-]+\.(jpg|png|webp|gif)$/.test(banner.url)) {
      await removeBannerFiles([{ path: path.join(bannerDirectory, path.basename(banner.url)) }])
    }
    return bannerRedirect(res, 'success', 'بنر حذف شد.')
  } catch (err) {
    return bannerRedirect(res, 'error', 'حذف بنر انجام نشد؛ دوباره تلاش کنید.')
  }
})
// End site banner routes.

app.post('/sw-admin/settings/profile', requireAdminAuth, async (req, res) => {
  try {
    const { name, email } = req.body

    if (!name || !name.trim() || !email || !email.trim()) {
      return res.redirect('/sw-admin/settings?tab=account&error=نام و ایمیل الزامی است')
    }

    const user = await User.findById(req.session.user.id)
    if (!user) return res.redirect('/sw-admin/login')

    user.name = name.trim()
    user.email = email.trim().toLowerCase()
    await actions.save(req, user)

    // نام و ایمیل داخل session هم به‌روز شود
    req.session.user.name = user.name
    req.session.user.email = user.email

    res.redirect('/sw-admin/settings?tab=account&success=پروفایل با موفقیت به‌روزرسانی شد')
  } catch (err) {
    console.error('Profile update error:', err)

    if (err.code === 11000) {
      return res.redirect('/sw-admin/settings?tab=account&error=این ایمیل برای کاربر دیگری ثبت شده است')
    }

    res.redirect('/sw-admin/settings?tab=account&error=خطا در به‌روزرسانی پروفایل')
  }
})

app.post('/sw-admin/settings/password', requireAdminAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'اطلاعات ارسالی نامعتبر است' })
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ success: false, message: 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد' })
    }

    const user = await User.findById(req.session.user.id).select('+password')

    if (!user || !(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ success: false, message: 'رمز عبور فعلی اشتباه است' })
    }

    user.password = newPassword
    await user.save()
    req.actionNotice = { message: 'رمز عبور تغییر کرد.' }

    res.json({ success: true })
  } catch (err) {
    console.error('Password change error:', err)
    res.status(500).json({ success: false, message: 'خطا در تغییر رمز عبور' })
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

    const fields = {
        siteName, siteUrl, email, phone, address, footerText, aboutIntro, aboutText,
        socialLinks: { instagram, telegram, linkedin, github },
        seo        : { metaTitle, metaDescription, keywords: String(keywords || '').split(/[,،]/).map(v => v.trim()).filter(Boolean) }
      }
    const setting = await Setting.findOne().select('_id').lean()
    if (setting) await actions.change(req, Setting, setting._id, fields)
    else await actions.create(req, Setting, fields)
    res.redirect('/sw-admin/settings')
  } catch (err) {
    res.status(500).send('خطا در ذخیره تنظیمات')
  }
})

// ─────────────────────────────────────────
//  PUBLIC CONTACT FORM (from front-end site)
// ─────────────────────────────────────────
app.post('/contact' , async (req, res) => {
  try {
    const { name, email, phone, subject, body = req.body.message, department, projectType } = req.body
    if (![name, email, body].every(value => typeof value === 'string' && value.trim()) ||
        !/^[^\s@]+@[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ success: false, message: 'نام، ایمیل معتبر و متن پیام را وارد کنید.' })
    }
    const projects = new Map([
      ['dedicated', 'توسعه اختصاصی'], ['ecommerce', 'فروشگاه آنلاین'],
      ['wordpress', 'وب‌سایت وردپرس'], ['uiux', 'طراحی رابط کاربری']
    ])
    await Ticket.create({
      requesterName : name,
      requesterEmail: email,
      requesterPhone: phone  || '',
      subject       : subject || projects.get(projectType) || 'بدون موضوع',
      department    : department || 'general',
      priority      : 'medium',
      status        : 'open',
      source        : 'contact_form',
      messages: [{
        sender : 'client',
        body
      }]
    })
    push.notify()

    await Activity.create({
      type        : 'ticket_created',
      title       : `تیکت جدید از ${name}`,
      icon        : 'bi-ticket-detailed-fill',
      colorVariant: 'warning'
    }).catch(error => console.warn('Ticket activity failed', error.name))

    res.json({ success: true, message: 'تیکت شما با موفقیت ثبت شد' })
  } catch (err) {
    res.status(500).json({ success: false, message: 'خطا در ثبت تیکت' })
  }
})

app.post('/sw-admin/projects/add', requireAdminAuth, async (req, res) => {
  try {
    const {
      title,
      client,
      category,
      startDate,
      deadline,
      techStack,
      description,
      progress          // ← اضافه شد
    } = req.body

    if (!title || !String(title).trim() || !client || !category) {
      return res.status(400).send('نام پروژه، مشتری و نوع پروژه الزامی هستند')
    }

    if (!mongoose.Types.ObjectId.isValid(client) || !mongoose.Types.ObjectId.isValid(category)) {
      return res.status(400).send('شناسه مشتری یا نوع پروژه معتبر نیست')
    }
    const [foundClient, foundCategory] = await Promise.all([
      Client.exists({ _id: client, isActive: true }),
      Category.exists({ _id: category, type: 'service', isActive: true })
    ])
    if (!foundClient || !foundCategory) return res.status(400).send('مشتری یا نوع پروژه انتخاب‌شده معتبر نیست')

    const parsedStartDate = normalizeDate(startDate)
    const parsedDeadline  = normalizeDate(deadline)

    if (startDate && !parsedStartDate) {
      return res.status(400).send('تاریخ شروع نامعتبر است')
    }
    if (deadline && !parsedDeadline) {
      return res.status(400).send('تاریخ ددلاین نامعتبر است')
    }

    await actions.create(req, Project, {
      title: title.trim(),
      client,
      category,
      startDate: parsedStartDate,
      deadline: parsedDeadline,
      techStack: normalizeTechStack(techStack),
      description: description ? description.trim() : '',
      status: 'active',
      progress: normalizeProgress(progress),
      createdBy: req.session.user.id || req.session.user._id
    })

    res.redirect('/sw-admin/projects')
  } catch (err) {
    console.error('Project create error:', err)
    res.status(500).send('خطا در ثبت پروژه')
  }
})




// خرجی اکسل پروژه ها
app.get('/sw-admin/projects/export' , requireAdminAuth , async (req, res) => {
  try {

    const projects = await Project.find()
      .populate('client', 'name company')
      .populate('category', 'title')
      .sort({ createdAt: -1 })
      .lean()

    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Projects')

    sheet.columns = [
      { header: 'نام پروژه', key: 'title', width: 30 },
      { header: 'مشتری', key: 'client', width: 25 },
      { header: 'نوع پروژه', key: 'category', width: 25 },
      { header: 'وضعیت', key: 'status', width: 18 },
      { header: 'پیشرفت', key: 'progress', width: 12 },
      { header: 'ددلاین', key: 'deadline', width: 18 },
      { header: 'تکنولوژی', key: 'tech', width: 35 }
    ]

    const statusMap = {
      active: 'در حال انجام',
      review: 'در ریویو',
      done: 'تحویل شده',
      hold: 'متوقف',
      cancelled: 'لغو شده'
    }

    projects.forEach(p => {

      const clientName =
        p.client?.company ||
        p.client?.name ||
        'بدون مشتری'

      const categoryTitle =
        p.category?.title ||
        'بدون نوع'

      const tech =
        Array.isArray(p.techStack)
          ? p.techStack.join(' · ')
          : ''

      sheet.addRow({
        title: p.title || '',
        client: clientName,
        category: categoryTitle,
        status: statusMap[p.status] || '',
        progress: `${p.progress || 0}%`,
        deadline: p.deadline
          ? new Date(p.deadline).toLocaleDateString('fa-IR')
          : '',
        tech
      })

    })

    sheet.getRow(1).font = { bold: true }

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )

    res.setHeader(
      'Content-Disposition',
      'attachment; filename=projects.xlsx'
    )

    await workbook.xlsx.write(res)

    res.end()

  } catch (err) {
    console.error(err)
    res.status(500).send('خطا در خروجی Excel')
  }
})





app.post('/sw-admin/packages/save' , requireAdminAuth , async (req,res)=>{

try{

const {
  id,
  name,
  slug,
  description,
  price,
  duration,
  category,
  features,
  isFeatured
} = req.body


const featureList = (features || '')
  .split('\n')
  .map(f => f.trim())
  .filter(Boolean)


if(id){

  const updated = await actions.change(req, Package, id,{
    name,
    slug,
    description,
    price,
    duration,
    category,
    features: featureList,
    isFeatured: !!isFeatured
  })
  if (!updated) return res.status(404).send('پکیج پیدا نشد.')

}else{

  await actions.create(req, Package, {
    name,
    slug,
    description,
    price,
    duration,
    category,
    features: featureList,
    isFeatured: !!isFeatured
  })

}

res.redirect('/sw-admin/packages')

}catch(err){

console.error(err)
res.status(500).send('Package error')

}

})



app.post('/sw-admin/packages/:id/toggle', requireAdminAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'شناسه نامعتبر است' })
    const pkg = await Package.findById(req.params.id);
    if (!pkg) return res.status(404).json({ success: false, message: 'Package not found' });
    pkg.isActive = typeof req.body.isActive === 'boolean' ? req.body.isActive : !pkg.isActive;
    await actions.save(req, pkg);
    res.json({ success: true, isActive: pkg.isActive });
  } catch (err) {
    console.error('Package status error:', err);
    res.status(500).json({ success: false });
  }
});
app.post('/sw-admin/packages/:id/delete' , requireAdminAuth , async (req,res)=>{

try{

    if (!await actions.remove(req, Package, req.params.id)) return res.status(404).send('رکورد پیدا نشد.')

res.redirect('/sw-admin/packages')

}catch(err){

console.error(err)
res.status(500).send('Delete error')

}

})

app.get('/sw-admin/login', async (req, res) => {
  if (req.session?.user) return res.redirect('/sw-admin');
  res.render('./admin/Login');
});

app.post('/sw-admin/login', async (req, res) => {
  const { email, password, remember } = req.body;

  try {
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      return res.status(400).render('admin/Login', {
        error: 'ایمیل و رمز عبور الزامی هستند',
        email: typeof email === 'string' ? email : ''
      });
    }

    const user = await User.findOne({
      email: email.toLowerCase().trim()
    }).select('+password');

    if (!user) {
      return res.status(401).render('admin/Login', {
        error: 'ایمیل یا رمز عبور اشتباه است',
        email
      });
    }

    if (!user.isActive) {
      return res.status(403).render('admin/Login', {
        error: 'حساب کاربری شما غیرفعال شده است',
        email
      });
    }

    const isMatch = await user.comparePassword(password);

    if (!isMatch) {
      return res.status(401).render('admin/Login', {
        error: 'ایمیل یا رمز عبور اشتباه است',
        email
      });
    }

    req.session.user = {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role
    };

    // «مرا به خاطر بسپار»: Û³Û° روز، وگرنه همان Û± روز پیش‌فرض
    if (remember) req.session.cookie.maxAge = 1000 * 60 * 60 * 24 * 30;

    res.redirect('/sw-admin');
  } catch (err) {
    console.error(err);
    res.status(500).render('admin/Login', {
      error: 'خطا در ورود به پنل',
      email: typeof email === 'string' ? email : ''
    });
  }
});

app.post('/sw-admin/logout', async (req, res) => {
  await push.logout(req).catch(() => console.warn('Push logout failed'))
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/sw-admin/login');
  });
});

app.post('/sw-admin/categories/add', requireAdminAuth, async (req, res) => {
  try {

    const { title } = req.body

    if (!title) {
      return res.status(400).json({ error: 'عنوان الزامی است' })
    }

    const slug = title
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')

    const category = await actions.create(req, Category, {
      title: title.trim(),
      slug,
      type: 'service'
    })

    res.json({
      success: true,
      category
    })

  } catch (err) {

    console.error(err)

    res.status(500).json({
      error: 'خطا در ساخت دسته‌بندی'
    })

  }
})










app.post('/sw-admin/service-categories/add', requireAdminAuth, async (req, res) => {
  try {
    const { title, type } = req.body   // ← type هم اضافه شد

    if (!title || !title.trim()) {
      return res.status(400).json({ ok: false, message: 'عنوان دسته‌بندی الزامی است' })
    }

    const categoryType = ['service', 'project', 'portfolio', 'blog'].includes(type) ? type : 'service'
    const cleanTitle = title.trim()
    const baseSlug = cleanTitle.toLowerCase().replace(/[^\u0600-\u06FFa-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category'
    const slug = baseSlug + '-' + Date.now().toString(36)
    const newCategory = await actions.create(req, Category, { title: cleanTitle, slug, type: categoryType })

    res.json({
      ok: true,
      category: {
        _id: newCategory._id,
        title: newCategory.title,
        type: newCategory.type
      }
    })
  } catch (err) {
    console.error('Category create error:', err)
    res.status(500).json({ ok: false, message: 'خطا در ثبت نوع پروژه' })
  }
})


// app.get('/sw-admin/blog-form' , async (req , res) => {
//   res.render('./admin/blog-form')
// })

app.get('/sw-admin/blog-form', requireAdminAuth, renderNewBlogForm)

async function renderNewBlogForm(req, res) {
  try {
    const authors = await User.find().select('name').sort({ name: 1 }).lean()
    const categoriesRaw = await BlogPost.distinct('category');
    const categories = categoriesRaw
      .filter(Boolean)
      .map(c => ({ slug: c, title: c })); // چون تو schema category فقط یه رشته‌ست

    res.render('admin/blog-form', {
      isEdit: false,
      item: {},   // آبجکت خالی تا item.title و بقیه خطا ندن
      authors,
      categories
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('خطا در بارگذاری فرم مقاله');
  }
}

// ─────────────────────────────────────
// GET  فرم ویرایش مقاله
// ─────────────────────────────────────
app.get('/sw-admin/blog-form/:id', requireAdminAuth, renderEditBlogForm)

async function renderEditBlogForm(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).send('شناسه مقاله معتبر نیست')
    const post = await BlogPost.findById(req.params.id).lean();
    if (!post) return res.status(404).send('مقاله یافت نشد');

    const authors = await User.find().select('name').sort({ name: 1 }).lean()
    const oldAuthorId = String(post.author || '')
    const matchingAuthor = mongoose.Types.ObjectId.isValid(oldAuthorId)
      ? authors.find(author => String(author._id) === oldAuthorId)
      : null
    const formItem = { ...post, author: matchingAuthor?.name || oldAuthorId }
    const categoriesRaw = await BlogPost.distinct('category');
    const categories = categoriesRaw

      .filter(Boolean)
      .map(c => ({ slug: c, title: c }));

    res.render('admin/blog-form', {
      isEdit: true,
      item: formItem,
      authors,
      categories
    });
  } catch (err) {
    console.error(err);
    res.status(500).send('خطا در بارگذاری فرم ویرایش مقاله');
  }
}

// ─────────────────────────────────────
// POST  ایجاد مقاله جدید
// ─────────────────────────────────────
app.post('/sw-admin/blog', requireAdminAuth, coverUpload(blogUpload, 10, renderNewBlogForm), async (req, res) => {
  try {
    const title = String(req.body.title || '').trim()
    const content = String(req.body.content || '').trim()
    const excerpt = String(req.body.excerpt || '').trim()
    const category = String(req.body.category || '').trim()
    const author = await resolveBlogAuthorName(req.body.author)
    const coverImageAlt = String(req.body.coverImageAlt || '').trim()
    const tags = normalizeBlogTags(req.body['tags[]'] ?? req.body.tags)
    const readingTime = parseBlogReadingTime(req.body.readTime)

    if (!title) return rejectBlogForm(req, res, 400, 'عنوان مقاله الزامی است')
    if (!hasBlogBodyContent(content)) return rejectBlogForm(req, res, 400, 'متن مقاله را وارد کنید')
    if (!author) return rejectBlogForm(req, res, 400, 'نویسنده را از فهرست انتخاب کنید')
    if (excerpt.length > 300) return rejectBlogForm(req, res, 400, 'خلاصه مقاله نباید بیشتر از ۳۰۰ نویسه باشد')
    if (coverImageAlt.length > 200) return rejectBlogForm(req, res, 400, 'متن جایگزین تصویر نباید بیشتر از ۲۰۰ نویسه باشد')
    if (readingTime === null) return rejectBlogForm(req, res, 400, 'زمان مطالعه باید عددی بین ۱ تا ۹۹۹ دقیقه باشد')

    const newPost = new BlogPost({
      title,
      slug: await uniqueBlogPostSlug(req.body.slug || title),
      excerpt,
      body: content,
      category,
      author,
      tags,
      readingTime,
      status: req.body.publish === '1' ? 'published' : 'draft',
      coverImage: updatedCover(req, 'blog', undefined),
      coverImageAlt
    });

    await actions.save(req, newPost);
    res.redirect('/sw-admin/blog?success=created');
  } catch (err) {
    console.error(err);
    if (err.code === 11000) return rejectBlogForm(req, res, 409, 'این نامک قبلاً استفاده شده است؛ نامک دیگری انتخاب کنید')
    return rejectBlogForm(req, res, 500, 'خطا در ذخیره مقاله؛ اطلاعات فرم را بررسی کنید')
  }
});



app.post('/clients/:id', requireAdminAuth, actions.notices, async (req, res) => {
  try {
    const { name, company, email, phone, address, notes } = req.body;

    if (!name || !name.trim()) {
      return res.redirect('/sw-admin/clients?error=نام مشتری الزامی است');
    }

    const updateData = {
      name: name.trim(),
      company: company ? company.trim() : '',
      email: email ? email.trim().toLowerCase() : undefined,
      phone: phone ? phone.trim() : '',
      address: address ? address.trim() : '',
      notes: notes ? notes.trim() : ''
    };

    // اگه ایمیل خالی فرستاده بشه، حذفش کن که unique index رو خراب نکنه
    if (!updateData.email) {
      delete updateData.email;
      delete updateData.email;
      updateData.$unset = { email: 1 };
    }

    const client = await actions.change(req, Client,
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!client) {
      return res.redirect('/sw-admin/clients?error=مشتری پیدا نشد');
    }

    res.redirect('/sw-admin/clients?success=اطلاعات مشتری با موفقیت به‌روزرسانی شد');
  } catch (err) {
    console.error('Edit client error:', err);

    if (err.code === 11000) {
      return res.redirect('/sw-admin/clients?error=این ایمیل قبلاً برای مشتری دیگری ثبت شده');
    }

    res.redirect('/sw-admin/clients?error=خطا در به‌روزرسانی اطلاعات مشتری');
  }
});

// ─────────────────────────────────────
// POST  ویرایش مقاله
// ─────────────────────────────────────
app.post('/sw-admin/blog/:id/update', requireAdminAuth, coverUpload(blogUpload, 10, renderEditBlogForm), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return rejectBlogForm(req, res, 400, 'شناسه مقاله معتبر نیست')
    const title = String(req.body.title || '').trim()
    const content = String(req.body.content || '').trim()
    const excerpt = String(req.body.excerpt || '').trim()
    const category = String(req.body.category || '').trim()
    const authorSelection = String(req.body.author || '').trim()
    const resolvedAuthor = await resolveBlogAuthorName(authorSelection)
    const coverImageAlt = String(req.body.coverImageAlt || '').trim()
    const tags = normalizeBlogTags(req.body['tags[]'] ?? req.body.tags)
    const readingTime = parseBlogReadingTime(req.body.readTime)

    const post = await BlogPost.findById(req.params.id);
    if (!post) return rejectBlogForm(req, res, 404, 'مقاله یافت نشد')
    const author = resolvedAuthor || (authorSelection === String(post.author || '').trim() ? authorSelection : '')
    if (!title) return rejectBlogForm(req, res, 400, 'عنوان مقاله الزامی است')
    if (!hasBlogBodyContent(content)) return rejectBlogForm(req, res, 400, 'متن مقاله را وارد کنید')
    if (!author) return rejectBlogForm(req, res, 400, 'نویسنده را از فهرست انتخاب کنید')
    if (excerpt.length > 300) return rejectBlogForm(req, res, 400, 'خلاصه مقاله نباید بیشتر از ۳۰۰ نویسه باشد')
    if (coverImageAlt.length > 200) return rejectBlogForm(req, res, 400, 'متن جایگزین تصویر نباید بیشتر از ۲۰۰ نویسه باشد')
    if (readingTime === null) return rejectBlogForm(req, res, 400, 'زمان مطالعه باید عددی بین ۱ تا ۹۹۹ دقیقه باشد')

    post.slug = await uniqueBlogPostSlug(req.body.slug || title, post._id)
    post.title = title;
    post.excerpt = excerpt;
    post.body = content;
    post.category = category;
    post.author = author;
    post.tags = tags;
    post.readingTime = readingTime;
    if (req.body.publish === '1') post.status = 'published'
    else if (req.body.publish === '0') post.status = 'draft'
    post.coverImageAlt = coverImageAlt;

    post.coverImage = updatedCover(req, 'blog', post.coverImage);
    await actions.save(req, post);
    res.redirect('/sw-admin/blog?success=updated');
  } catch (err) {
    console.error(err);
    if (err.code === 11000) return rejectBlogForm(req, res, 409, 'این نامک قبلاً استفاده شده است؛ نامک دیگری انتخاب کنید')
    return rejectBlogForm(req, res, 500, 'خطا در به‌روزرسانی مقاله')
  }
});


//لود کردن صفحات استاتیک سایت


app.get('/services', async (req, res) => {
    res.render('services', { siteSetting: await Setting.findOne().lean() });
});

app.get('/portfolio', (req, res) => res.redirect('/#portfolio'))
app.get('/packages', (req, res) => res.redirect('/#packages'))

app.get('/about', async (req, res) => {
    const [siteSetting, members] = await Promise.all([
      Setting.findOne().lean(),
      TeamMember.ordered({ published: true }).select('name image avatarIcon position bio skills contacts').lean()
    ])
    res.render('about', { siteSetting, members, safeImage: TeamMember.safeImage, contactHref: TeamMember.contactHref })
});

app.get('/contact', async (req, res) => {
    res.render('contact', { siteSetting: await Setting.findOne().lean() });
});
// ─────────────────────────────────────────
//  404
// ─────────────────────────────────────────
app.use((req, res) => {
  res.status(404).render('404')
})

module.exports = app
