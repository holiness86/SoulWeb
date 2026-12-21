const { eligibleAssignee, taskScope, availableTaskAssignees } = require('../controllers/task-access')
const mongoose   = require('mongoose')
const moment     = require('jalali-moment');
const User      = require('../models/user.model')
const Project   = require('../models/project.model')
const Task      = require('../models/task.model')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const { toEnglishDigits } = require('../controllers/normalize')
const app = require('express').Router()

// ─────────────────────────────────────────
//  ADMIN — TASKS (AJAX-friendly)
// ─────────────────────────────────────────
app.get('/sw-admin/tasks' , requireAdminAuth , async (req, res) => {
  try {
    const [tasks, taskAssignees, projects] = await Promise.all([
      Task.find(taskScope(req, res)).populate('assignedTo', 'name').populate('project', 'title').sort({ createdAt: -1 }),
      availableTaskAssignees(res),
      res.locals.access('projects') ? Project.find({ status: { $ne: 'cancelled' } }).select('title').sort({ createdAt: -1 }).lean() : []
    ])
    res.render('admin/Tasks', { tasks, projects, taskAssignees, taskUserId: req.session.user.id })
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
    if (!res.locals.manageAccounts && assignedTo !== creator) return respondError(403, 'ارجاع وظیفه به دیگران فقط برای مدیر مجاز است')

    if (!cleanTitle) return respondError(400, 'عنوان وظیفه الزامی است')
    if (cleanTitle.length > 140) return respondError(400, 'عنوان وظیفه نباید بیشتر از ۱۴۰ نویسه باشد')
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
      if (!parsedDueDate || Number.isNaN(parsedDueDate.getTime())) return respondError(400, 'تاریخ موعد معتبر نیست')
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
          isDone: false
        }
      })
    }

    res.redirect('/sw-admin/tasks')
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
    res.redirect('/sw-admin/tasks')
  } catch (err) {
    res.status(500).render('500')
  }
})

module.exports = app
