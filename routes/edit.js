const router = require('express').Router()
const { requireAdminAuth } = require('../middlewares/auth')
const { taskScope } = require('../controllers/task-access')
const actions = require('../admin-actions')
const Task = require('../models/task.model')
const Ticket = require('../models/Ticket.model')
const Invoice = require('../models/invoice.model')

const forms = {
  tasks: { model: Task, title: 'ویرایش وظیفه', field: 'title', label: 'عنوان', max: 140 },
  tickets: { model: Ticket, title: 'ویرایش تیکت', field: 'subject', label: 'موضوع', max: 200 },
  invoices: { model: Invoice, title: 'ویرایش فاکتور', field: 'notes', label: 'یادداشت', max: 2000 }
}

for (const [section, form] of Object.entries(forms)) {
  const base = '/sw-admin/' + section
  const load = async (req, res, next) => {
    const scope = section === 'tasks' ? taskScope(req, res) : {}
    const record = await form.model.findOne({ _id: req.params.id, ...scope })
    if (!record) return res.status(404).render('404')
    res.locals.record = record
    res.locals.form = form
    res.locals.section = section
    next()
  }
  router.get(base + '/:id/edit', requireAdminAuth, load, (req, res) => res.render('admin/edit'))
  router.post(base + '/:id/update', requireAdminAuth, load, async (req, res) => {
    const { record } = res.locals
    const input = req.body?.[form.field]
    const reject = () => res.status(422).render('admin/edit', { error: 'اطلاعات فرم را بررسی کنید.' })
    if (typeof input !== 'string' || input.length > form.max || (!input.trim() && section !== 'invoices')) return reject()
    record[form.field] = input.trim()
    if (section === 'tasks') {
      if (!['low','medium','high'].includes(req.body.priority)) return reject()
      record.priority = req.body.priority
    }
    if (section === 'invoices' && record.status === 'draft') {
      const rows = req.body.items
      if (!Array.isArray(rows) || rows.length !== record.items.length) return reject()
      for (const [index, row] of rows.entries()) {
        const quantity = Number(row.quantity), unitPrice = Number(row.unitPrice)
        if (typeof row.description !== 'string' || !row.description.trim() ||
            !Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(unitPrice) || unitPrice < 1) return reject()
        record.items[index].set({ description: row.description.trim(), quantity, unitPrice })
      }
    }
    await actions.save(req, record)
    res.redirect(303, base)
  })
}
module.exports = router
