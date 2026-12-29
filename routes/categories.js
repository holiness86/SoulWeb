const router = require('express').Router()
const mongoose = require('mongoose')
const Category = require('../models/category')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const taxonomy = require('../controllers/category-options')
const base = '/sw-admin/settings/categories'
const {types}=taxonomy

router.use(base, requireAdminAuth)
router.get(base, async (req, res) => {
  const groups = await Promise.all(Object.keys(types).map(type=>taxonomy.options(type,{includeInactive:true})))
  res.render('admin/categories', { categories:groups.flat(), types, error: req.flash('category') })
})
router.post([base, base + '/:id/update', base + '/:id/delete'], async (req, res) => {
  const id = req.params.id
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''
  if (id && !mongoose.isObjectIdOrHexString(id)) return res.sendStatus(400)
  const category=id?await Category.findById(id).lean():null
  if (id&&!category) return res.sendStatus(404)
  if (req.path.endsWith('/delete')) {
    if (await actions.used({ model: 'Category', key: id })) req.flash('category', 'ابتدا برای موارد این دسته، دسته دیگری انتخاب کنید.')
    else if (category.type==='portfolio'&&Object.hasOwn(taxonomy.portfolioDefaults,category.slug)) {
      // A built-in key cannot be deleted into its implicit legacy fallback.
      req.flash('category','دسته پایه را به جای حذف می توانید غیرفعال کنید.')
    } else await actions.remove(req, Category, id)
  } else if (!title || title.length > taxonomy.maxTitle || (!id && !Object.hasOwn(types, req.body.type))) {
    req.flash('category', 'نوع و عنوان دسته بندی را بررسی کنید.')
  } else if (id) {
    // Deactivation blocks new assignments but keeps all existing records readable.
    const isActive = req.body.isActive===undefined?category.isActive: req.body.isActive==='1'
    await actions.change(req, Category, id, { title, isActive })
  } else {
    const result=await taxonomy.create(req,actions,req.body.type,title,req.body.legacySlug)
    if(result.error)req.flash('category',result.error)
  }
  res.redirect(303, base)
})

// Each inline creator inherits exactly the permission of its owning form.
for(const [section,type] of [['blog','blog'],['portfolio','portfolio'],['services','service'],['projects','project']]){
  router.post('/sw-admin/'+section+'/categories/add',requireAdminAuth,async(req,res)=>{
    const result=await taxonomy.create(req,actions,type,req.body?.title)
    if(result.error)return res.status(422).json({ok:false,message:result.error})
    return res.json({ok:true,category:result.row})
  })
}
module.exports = router
