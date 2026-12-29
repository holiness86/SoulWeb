const { eligibleAssignee, taskScope, availableTaskAssignees } = require('../controllers/task-access')
const mongoose   = require('mongoose')
const moment     = require('jalali-moment');
const User      = require('../models/user.model')
const Project   = require('../models/project.model')
const Task      = require('../models/task.model')
const Rule = require('../models/recurringTask.model')
const { randomUUID } = require('node:crypto')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const { toEnglishDigits } = require('../controllers/normalize')
const app = require('express').Router()

// ─────────────────────────────────────────
//  ADMIN — TASKS (AJAX-friendly)
// ─────────────────────────────────────────
app.get('/sw-admin/tasks' , requireAdminAuth , async (req, res) => {
  try {
    const projectFilter = req.query.project || ''
    if(projectFilter && (!mongoose.isObjectIdOrHexString(projectFilter) || !res.locals.access('projects'))) return res.sendStatus(403)
    if(projectFilter && !await Project.exists({_id:projectFilter}))return res.sendStatus(404)
    const [tasks, taskAssignees, projects] = await Promise.all([
      Task.find({...taskScope(req, res),...(projectFilter?{project:projectFilter}:{})}).populate('assignedTo', 'name').populate('project', 'title').sort({ createdAt: -1 }),
      availableTaskAssignees(res),
      res.locals.access('projects') ? Project.find({ status: { $ne: 'cancelled' } }).select('title').sort({ createdAt: -1 }).lean() : []
    ])
    res.render('admin/Tasks', { tasks, projects, taskAssignees, taskUserId: req.session.user.id, projectFilter })
  } catch (err) {
    res.status(500).render('500')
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
    if (!res.locals.manageAccounts && assignedTo !== creator) return respondError(403, 'فقط مدیر می‌تواند وظیفه را به دیگران واگذار کند')

    if (!cleanTitle) return respondError(400, 'عنوان وظیفه را وارد کنید')
    if (cleanTitle.length > 140) return respondError(400, 'عنوان وظیفه را در حداکثر ۱۴۰ نویسه بنویسید')
    if (typeof assignedTo !== 'string' || !mongoose.isObjectIdOrHexString(assignedTo) ||
        !await User.exists({ _id: assignedTo, ...eligibleAssignee })) return respondError(400, 'مسئول انتخاب‌شده معتبر نیست')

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
      if (!parsedDueDate || Number.isNaN(parsedDueDate.getTime())) return respondError(400, 'تاریخ را بررسی کنید')
    }

    let projectId = null
    if (project) {
      if (!res.locals.access('projects')) return respondError(403, 'به پروژه‌ها دسترسی ندارید.')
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
    await require('../push').task(task)

    if (wantsJson) {
      return res.json({
        success: true,
        task: {
          _id: task._id,
          title: task.title,
          priority: task.priority,
          dueDate: task.dueDate,
          project: task.project,
          isDone: false
        }
      })
    }

    res.redirect('/sw-admin/tasks')
  } catch (err) {
    console.error('Task create error:', err)
    respondError(500, 'وظیفه ثبت نشد. دوباره تلاش کنید')
  }
})

// toggle done — returns JSON for fetch calls from dashboard
app.post('/sw-admin/tasks/:id/toggle' , requireAdminAuth , async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ success: false, message: 'شناسه وظیفه معتبر نیست' })
    const task   = await Task.findOne({ _id: req.params.id, ...taskScope(req, res) })
    if (!task) return res.status(404).json({ success: false, message: 'وظیفه پیدا نشد' })
    task.isDone  = !task.isDone
    if (!task.isDone) task.workState = 'todo'
    task.doneAt  = task.isDone ? new Date() : null
    await actions.save(req, task)
    res.json({ success: true, isDone: task.isDone })
  } catch (err) {
    res.status(500).json({ success: false })
  }
})

app.post('/sw-admin/tasks/:id/state', requireAdminAuth, async (req,res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !['todo','doing'].includes(req.body?.state)) return res.sendStatus(400)
  const task = await Task.findOne({_id:req.params.id,...taskScope(req,res),isDone:false})
  if (!task) return res.sendStatus(404)
  task.workState=req.body.state
  await actions.save(req,task)
  res.redirect(303,'/sw-admin/tasks')
})

const recurrencePath = '/sw-admin/tasks/recurring'
const recurrenceAccess = (req,res,next) => res.locals.manageAccounts ? next() : res.sendStatus(403)
app.get(recurrencePath,requireAdminAuth,recurrenceAccess,async(req,res)=>{
  req.session.recurringToken ||= randomUUID()
  const [rules,assignees,projects] = await Promise.all([Rule.find().populate('assignedTo','name').populate('project','title status').sort({createdAt:-1}).lean(),availableTaskAssignees(res),Project.find({status:{$in:['active','review']}}).select('title').sort({title:1}).limit(200).lean()])
  const today = new Date()
  const date = require('../controllers/crm').dateKey(today)
  const dayStart = new Date(date+'T00:00:00+03:30'), dayEnd = new Date(dayStart.getTime()+86400000)
  const performance = await Task.aggregate([{$match:{isDone:true,doneAt:{$gte:dayStart,$lt:dayEnd}}},{$group:{_id:'$assignedTo',count:{$sum:1}}}])
  res.render('admin/RecurringTasks',{rules,assignees,projects,token:req.session.recurringToken,performance,path:recurrencePath})
})
app.post(recurrencePath,requireAdminAuth,recurrenceAccess,async(req,res)=>{
  const b = req.body || {}
  if (!b.token || b.token !== req.session.recurringToken) return res.sendStatus(403)
  if (typeof b.title !== 'string' || !b.title.trim() || b.title.length>140 || !mongoose.isObjectIdOrHexString(b.assignedTo) || !await User.exists({_id:b.assignedTo,...eligibleAssignee})) return res.status(400).send('عنوان و مسئول را بررسی کنید')
  const frequency = b.frequency, weekday = Number(b.weekday), monthday = Number(b.monthday)
  if (!['daily','weekly','monthly','monthlyJalali'].includes(frequency) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(b.time||'') || (frequency==='weekly'&&(!Number.isInteger(weekday)||weekday<0||weekday>6)) || (['monthly','monthlyJalali'].includes(frequency)&&(!Number.isInteger(monthday)||monthday<1||monthday>31))) return res.status(400).send('زمان تکرار را بررسی کنید')
  if(b.project!==undefined&&b.project!==''&&(!mongoose.isObjectIdOrHexString(b.project)||!await Project.exists({_id:b.project,status:{$in:['active','review']}})))return res.status(400).send('پروژه معتبر نیست یا در حال اجرا نیست.')
  await Rule.create({...(b.project?{project:b.project}:{}),title:b.title,assignedTo:b.assignedTo,createdBy:req.session.user.id,frequency,weekday:frequency==='weekly'?weekday:undefined,monthday:['monthly','monthlyJalali'].includes(frequency)?monthday:undefined,time:b.time,priority:['low','medium','high'].includes(b.priority)?b.priority:'medium'})
  res.redirect(303,recurrencePath)
})
app.post(recurrencePath+'/:id/toggle',requireAdminAuth,recurrenceAccess,async(req,res)=>{
  if (!req.body?.token || req.body.token!==req.session.recurringToken) return res.sendStatus(403)
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404)
  const rule = await Rule.findById(req.params.id)
  if (!rule) return res.sendStatus(404)
  rule.active=!rule.active
  await rule.save()
  res.redirect(303,recurrencePath)
})

app.post('/sw-admin/tasks/:id/delete' , requireAdminAuth , async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).send('شناسه وظیفه معتبر نیست')
    const deleted = await actions.remove(req, Task, req.params.id, taskScope(req, res))
    if (!deleted) return res.status(404).send('وظیفه پیدا نشد')
    res.redirect('/sw-admin/tasks')
  } catch (err) {
    res.status(500).render('500')
  }
})

module.exports = app
