const mongoose   = require('mongoose')
const ExcelJS    = require('exceljs')
const Client    = require('../models/client.model')
const Project   = require('../models/project.model')
const Prospect  = require('../models/prospect.model')
const Invoice = require('../models/invoice.model')
const Task = require('../models/task.model')
const Expense = require('../models/expense.model')
const {projectWorkspace}=require('../controllers/project-workspace')
const Category  = require('../models/category')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const { normalizeDate, normalizeTechStack, normalizeProgress } = require('../controllers/normalize')
const app = require('express').Router()

// ─────────────────────────────────────────
//  ADMIN — PROJECTS
// ─────────────────────────────────────────
app.get('/sw-admin/projects', requireAdminAuth, async (req, res) => {
  try {

    const { status, search, customer, client: prefillClient, prospect: prefillProspect } = req.query
    const filter = {}
    if (customer !== undefined && !mongoose.isObjectIdOrHexString(customer)) return res.sendStatus(400)
    if (customer) filter.client = customer
    const crmEntry = prefillProspect && mongoose.isObjectIdOrHexString(prefillProspect) &&
      mongoose.isObjectIdOrHexString(prefillClient) && res.locals.access('prospects') &&
      res.locals.access('projects') === 'edit'
      ? await Prospect.findOne({_id:prefillProspect,client:prefillClient}).select('firstName lastName need client').lean() : null
    if (prefillProspect !== undefined && !crmEntry) return res.status(400).send('پرونده CRM با مشتری انتخاب شده همخوانی ندارد.')

    if (typeof status==='string' && Project.schema.path('status').enumValues.includes(status)) filter.status=status
    if (typeof search==='string' && search.trim()) filter.title={ $regex:search.trim().slice(0,100).replace(/[.*+?^{}()|[\]\\$]/g, '\\$&'), $options:'i' }

    const projects = await Project.find(filter)
      .populate('client', 'name company')
      .populate('category', 'title slug')
      .sort({ createdAt: -1 })
      .lean()

    const clients = await Client.find({ isActive: true })
      .sort({ name: 1 })
      .lean()

    const serviceCategories = await Category.find({ type: { $in:['service','project'] }, isActive: true }).sort({ order: 1, title: 1 }).lean()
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
  query: req.query, crmEntry, customer: customer || ''
});

  } catch (err) {
    console.error(err)
    res.status(500).render('500')
  }
})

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
    } = req.body || {}

    if (typeof title !== 'string' || !title.trim() || typeof client !== 'string' || !client || typeof category !== 'string' || !category ||
        [description, startDate, deadline].some(value => value != null && typeof value !== 'string')) {
      return res.status(400).send('نام پروژه را بنویسید و مشتری و نوع پروژه را انتخاب کنید')
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id) ||
        !mongoose.Types.ObjectId.isValid(client) ||
        !mongoose.Types.ObjectId.isValid(category)) {
      return res.status(400).send('شناسه پروژه، مشتری یا نوع پروژه معتبر نیست')
    }

    const current = await Project.findById(req.params.id).select('client category sourceProspect status endDate').lean()
    if (!current) return res.status(404).send('پروژه پیدا نشد')

    if (String(current.client)!==client && (await Invoice.exists({project:req.params.id}) || await require('../models/Ticket.model').exists({project:req.params.id}))) return res.status(409).send('این پروژه فاکتور یا تیکت مرتبط دارد. برای حفظ ارتباط مشتری، مشتری آن قابل تغییر نیست.')

    const [validClient, validCategory] = await Promise.all([
      String(current.client) === client || Client.exists({ _id: client, isActive: true }),
      String(current.category) === category || Category.exists({ _id: category, type: { $in:['service','project'] }, isActive: true })
    ])
    if (!validClient || !validCategory) {
      return res.status(400).send('مشتری و نوع پروژه را دوباره بررسی کنید')
    }

    const parsedStartDate = normalizeDate(startDate)
    const parsedDeadline  = normalizeDate(deadline)

    if (startDate && !parsedStartDate) {
      return res.status(400).send('تاریخ شروع را بررسی کنید')
    }
    if (deadline && !parsedDeadline) {
      return res.status(400).send('مهلت تحویل را بررسی کنید')
    }

    const nextStatus=['active','review','done','hold','cancelled'].includes(status)?status:'active'
    const milestone=nextStatus==='done'&&current.status!=='done'?{endDate:new Date()}:nextStatus!=='done'&&current.status==='done'?{endDate:null}:{}
    const updatedProject = await actions.change(req, Project, req.params.id, {
      title: title.trim(),
      client,
      category,
      status: nextStatus,
      ...milestone,
      progress: normalizeProgress(progress),
      startDate: parsedStartDate,
      deadline: parsedDeadline,
      techStack: normalizeTechStack(techStack),
      description: description ? description.trim() : '',
      ...(current.sourceProspect && String(current.client)!==client ? {$unset:{sourceProspect:1}} : {})
    }, { returnDocument: 'after', runValidators: true })

    if (!updatedProject) return res.status(404).send('پروژه پیدا نشد')

    res.redirect('/sw-admin/projects')
  } catch (err) {
    console.error('Project update error:', err)
    res.status(500).render('500')
  }
})

app.post('/sw-admin/projects/:id/delete' , requireAdminAuth , async (req, res) => {
  try {

    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
    const linked=await Promise.all([Task,Invoice,Expense,require('../models/portfolio.model'),require('../models/review.model'),require('../models/Ticket.model'),require('../models/recurringTask.model')].map(Model=>Model.exists({project:req.params.id})))
    if(linked.some(Boolean)) return res.redirect('/sw-admin/projects?error='+encodeURIComponent('پروژه دارای وظیفه، برنامه دوره ای، فاکتور، هزینه، تیکت یا محتوای مرتبط است. به جای حذف، وضعیت آن را تغییر دهید.'))
    if (!await actions.remove(req, Project, req.params.id)) return res.status(404).send('موردی پیدا نشد.')
    res.redirect('/sw-admin/projects')
  } catch (err) {
    console.error(err)
    res.status(500).render('500')
  }
})

app.post('/sw-admin/projects/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { status } = req.body || {};
    const allowed = ['active', 'review', 'done', 'hold', 'cancelled'];

    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: 'وضعیت نامعتبر است' });
    }

    if(!mongoose.isObjectIdOrHexString(req.params.id))return res.status(400).json({success:false,message:'شناسه پروژه معتبر نیست'})
    const current=await Project.findById(req.params.id).select('status endDate').lean()
    if(!current)return res.status(404).json({success:false,message:'پروژه پیدا نشد'})
    const milestone=status==='done'&&current.status!=='done'?{endDate:new Date()}:status!=='done'&&current.status==='done'?{endDate:null}:{}
    const project = await actions.change(req, Project,
      req.params.id,
      { status,...milestone },
      { returnDocument: 'after' }
    );

    if (!project) {
      return res.status(404).json({ success: false, message: 'پروژه پیدا نشد' });
    }

    res.json({ success: true, status: project.status });
  } catch (err) {
    console.error('Project status error:', err);
    res.status(500).json({ success: false, message: 'وضعیت پروژه تغییر نکرد' });
  }
});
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
      progress, sourceProspect
    } = req.body || {}

    if (typeof title !== 'string' || !title.trim() || typeof client !== 'string' || !client || typeof category !== 'string' || !category ||
        [description, startDate, deadline].some(value => value != null && typeof value !== 'string')) {
      return res.status(400).send('نام پروژه را بنویسید و مشتری و نوع پروژه را انتخاب کنید')
    }

    if (!mongoose.Types.ObjectId.isValid(client) || !mongoose.Types.ObjectId.isValid(category)) {
      return res.status(400).send('شناسه مشتری یا نوع پروژه معتبر نیست')
    }
    const [foundClient, foundCategory] = await Promise.all([
      Client.exists({ _id: client, isActive: true }),
      Category.exists({ _id: category, type: { $in:['service','project'] }, isActive: true })
    ])
    if (!foundClient || !foundCategory) return res.status(400).send('مشتری و نوع پروژه را دوباره بررسی کنید')

    const parsedStartDate = normalizeDate(startDate)
    const parsedDeadline  = normalizeDate(deadline)

    if (startDate && !parsedStartDate) {
      return res.status(400).send('تاریخ شروع را بررسی کنید')
    }
    if (deadline && !parsedDeadline) {
      return res.status(400).send('مهلت تحویل را بررسی کنید')
    }

    if (sourceProspect && (!mongoose.isObjectIdOrHexString(sourceProspect) || !res.locals.access('prospects') ||
        !await Prospect.exists({_id:sourceProspect,client}))) {
      return res.status(400).send('پرونده CRM با مشتری انتخاب شده همخوانی ندارد.')
    }
    const project = await actions.create(req, Project, {
      title: title.trim(),
      client,
      category,
      startDate: parsedStartDate,
      deadline: parsedDeadline,
      techStack: normalizeTechStack(techStack),
      description: description ? description.trim() : '',
      status: 'active',
      progress: normalizeProgress(progress),
      ...(sourceProspect ? {sourceProspect} : {}),
      createdBy: req.session.user.id || req.session.user._id
    })

    res.redirect(sourceProspect ? '/sw-admin/projects?customer='+encodeURIComponent(client)+'#'+project._id : '/sw-admin/projects')
  } catch (err) {
    console.error('Project create error:', err)
    res.status(500).render('500')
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
      { header: 'مهلت تحویل', key: 'deadline', width: 18 },
      { header: 'تکنولوژی', key: 'tech', width: 35 }
    ]

    const statusMap = {
      active: 'در حال انجام',
      review: 'در حال بررسی',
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
    res.status(500).render('500')
  }
})

app.get('/sw-admin/projects/:id',requireAdminAuth,async(req,res)=>{
  if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
  const project=await Project.findById(req.params.id).populate('client','name company isActive').populate('category','title').lean()
  if(!project)return res.status(404).render('404')
  res.render('admin/ProjectProfile',{project,...await projectWorkspace(req,res,project)})
})

module.exports = app
