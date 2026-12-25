const router = require('express').Router()
const { randomUUID } = require('node:crypto')
const Category = require('../models/category')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const base = '/sw-admin/settings/categories'
const types = { service: 'خدمات', project: 'پروژه', portfolio: 'نمونه‌کار', blog: 'وبلاگ' }

router.use(base, requireAdminAuth)
router.get(base, async (req, res) => {
  const categories = await Category.find().sort({ type: 1, title: 1 }).lean()
  res.render('admin/categories', { categories, types, error: req.flash('category') })
})

router.post([base, base + '/:id/update', base + '/:id/delete'], async (req, res) => {
  const id = req.params.id
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''
  if (req.path.endsWith('/delete')) {
    if (await actions.used({ model: 'Category', key: id })) req.flash('category', 'ابتدا برای موارد این دسته، دستهٔ دیگری انتخاب کنید.')
    else await actions.remove(req, Category, id)
  } else if (!title || title.length > 15 || (!id && !Object.hasOwn(types, req.body.type))) {
    req.flash('category', 'نوع و عنوان دسته‌بندی را بررسی کنید.')
  } else if (id) {
    await actions.change(req, Category, id, { title })
  } else {
    await actions.create(req, Category, { title, type: req.body.type, slug: randomUUID() })
  }
  res.redirect(303, base)
})
module.exports = router
