const mongoose   = require('mongoose')
const Client    = require('../models/client.model')
const Project   = require('../models/project.model')
const Task = require('../models/task.model')
const { taskScope } = require('../controllers/task-access')
const ClientPortalAccount = require('../models/clientPortalAccount.model')
const {phoneKey} = require('../controllers/crm')
const Prospect  = require('../models/prospect.model')
const Invoice   = require('../models/invoice.model')
const Ticket    = require('../models/Ticket.model')
const Portfolio = require('../models/portfolio.model')
const Review    = require('../models/review.model')
const Category  = require('../models/category')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const app = require('express').Router()

// ─────────────────────────────────────────
//  ADMIN — CLIENTS
// ─────────────────────────────────────────

app.get('/sw-admin/clients', requireAdminAuth, async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1)
    const limit = 6
    const skip = (page - 1) * limit

    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0,100) : ''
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

    const clientsWithProjects = res.locals.access('projects') ? await Promise.all(
      clients.map(async (client) => {
        const projectsCount = await Project.countDocuments({ client: client._id })
        const lastProject = await Project.findOne({ client: client._id })
          .sort({ createdAt: -1 })
          .select('title')
          .lean()

        return { ...client, projectsCount, projectTitle: lastProject ? lastProject.title : '---' }
      })
    ) : clients

    const totalPages = Math.ceil(filteredCount / limit)

    const notices = {
      error: {
        name_required: 'نام مشتری را وارد کنید',
        email_invalid: 'نشانی ایمیل را بررسی کنید',
        email_taken: 'این ایمیل قبلاً برای مشتری دیگری ثبت شده است',
        category_invalid: 'دسته‌بندی را دوباره انتخاب کنید',
        client_missing: 'مشتری پیدا نشد',
        client_has_records: 'این مشتری به پروژه، فاکتور یا محتوای دیگری مرتبط است. به‌جای حذف، او را غیرفعال کنید',
        save_failed: 'اطلاعات مشتری ذخیره نشد'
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
    res.status(500).render('500')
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
      phone: phoneKey(phone),
      address: String(address || '').trim(),
      notes: String(notes || '').trim(),
      // The client list renders initials as plain text, never an embedded image.
      avatar: typeof avatar === 'string' && !/^\s*data:/i.test(avatar) && avatar.length <= 2048 ? avatar || undefined : undefined,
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
      ClientPortalAccount.exists({client:clientId}),
      Project.exists({ client: clientId }),
      Invoice.exists({ client: clientId }),
      Ticket.exists({ client: clientId }),
      Review.exists({ client: clientId }),
      Portfolio.exists({ client: clientId }),
      require('../models/prospect.model').exists({ client: clientId }),
      require('../models/subscription.model').exists({client:clientId})
    ])
    if (linkedRecords.some(Boolean)) return res.redirect('/sw-admin/clients?error=client_has_records')
    const deleted = await actions.remove(req, Client, req.params.id)
    res.redirect(deleted ? '/sw-admin/clients?success=deleted' : '/sw-admin/clients?error=client_missing')
  } catch (err) {
    res.status(500).render('500')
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
      'نام', 'شرکت', 'ایمیل', 'تلفن', 'دسته‌بندی', 'نشانی', 'یادداشت', 'وضعیت', 'تاریخ ثبت'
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
    res.status(500).render('500')
  }
})

app.get('/sw-admin/clients/:id', requireAdminAuth, async (req,res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
  const client = await Client.findById(req.params.id).populate('category','title').lean()
  if (!client) return res.status(404).render('404')
  const access=res.locals.access
  const filter={client:client._id}
  async function section(model,permission,fields,scope=filter) {
    if(!access(permission))return null
    const [rows,count]=await Promise.all([model.find(scope).select(fields).sort({createdAt:-1}).limit(25).lean(),model.countDocuments(scope)])
    return {rows,count}
  }
  const leadIds = access('tickets') ? await Prospect.distinct('_id',filter) : []
  const ticketScope = leadIds.length ? {$or:[filter,{client:null,prospect:{$in:leadIds}}]} : filter
  const [prospects,projects,tickets,invoices]=await Promise.all([
    section(Prospect,'prospects','firstName lastName need stage convertedAt updatedAt nextFollowUp'),
    section(Project,'projects','title status progress deadline sourceProspect'),
    section(Ticket,'tickets','ticketNo subject status',ticketScope),
    section(Invoice,'invoices','invoiceNumber status total project dueDate')
  ])
  // Project visibility and the ordinary task assignment scope both apply here.
  let tasks = null
  if(access('projects') && access('tasks')) {
    const projectIds = await Project.distinct('_id',filter)
    tasks = await section(Task,'tasks','title isDone priority workState dueDate project',{project:{$in:projectIds},...taskScope(req,res)})
  }
  res.render('admin/ClientProfile',{client,prospects,projects,tickets,invoices,tasks})
})

app.post('/sw-admin/clients/:id/update', requireAdminAuth, async (req, res) => {
  try {
    const { name, company, email, phone, address, notes, category, isActive } = req.body;
    const cleanName = String(name || '').trim()
    const cleanEmail = String(email || '').trim().toLowerCase()

    if (!cleanName) return res.redirect('/sw-admin/clients?error=name_required')
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.redirect('/sw-admin/clients?error=client_missing')
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return res.redirect('/sw-admin/clients?error=email_invalid')
    if (category && (!mongoose.Types.ObjectId.isValid(category) || (!await Category.exists({ _id: category, type: 'service', isActive: true }) && !await Client.exists({ _id: req.params.id, category })))) {
      return res.redirect('/sw-admin/clients?error=category_invalid')
    }

    const updateData = {
      $set: {
        name: cleanName,
        company: String(company || '').trim(),
        phone: phoneKey(phone),
        address: String(address || '').trim(),
        notes: String(notes || '').trim(),
        category: category || null,
        isActive: isActive === 'on'
      }
    }
    if (cleanEmail) updateData.$set.email = cleanEmail
    else updateData.$unset = { email: 1 }

    const client = await actions.change(req, Client, req.params.id, updateData, {
      returnDocument: 'after',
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
app.post('/clients/:id', requireAdminAuth, actions.notices, async (req, res) => {
  try {
    const { name, company, email, phone, address, notes } = req.body;

    if (!name || !name.trim()) {
      return res.redirect('/sw-admin/clients?error=نام مشتری را وارد کنید');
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
      updateData.$unset = { email: 1 };
    }

    const client = await actions.change(req, Client,
      req.params.id,
      updateData,
      { returnDocument: 'after', runValidators: true }
    );

    if (!client) {
      return res.redirect('/sw-admin/clients?error=مشتری پیدا نشد');
    }

    res.redirect('/sw-admin/clients?success=اطلاعات مشتری به‌روز شد');
  } catch (err) {
    console.error('Edit client error:', err);

    if (err.code === 11000) {
      return res.redirect('/sw-admin/clients?error=این ایمیل قبلاً برای مشتری دیگری ثبت شده');
    }

    res.redirect('/sw-admin/clients?error=تغییرات مشتری ذخیره نشد');
  }
});

module.exports = app
