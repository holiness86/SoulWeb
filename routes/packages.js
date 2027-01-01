const mongoose   = require('mongoose')
const Client    = require('../models/client.model')
const Review    = require('../models/review.model')
const Package   = require('../models/package.model')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const app = require('express').Router()

// ─────────────────────────────────────────
//  ADMIN — PACKAGES
// ─────────────────────────────────────────
app.get('/sw-admin/packages' , requireAdminAuth , async (req, res) => {
  try {
    // همه پکیج‌ها را بر اساس فیلد order مرتب می‌کنیم (مثل ترتیب پایه/اقتصادی/حرفه‌ای/سازمانی)
    const packages = await Package.find().sort({ order: 1, createdAt: 1, _id: 1 });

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
    res.status(500).render('500');
  }
});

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
    res.status(500).render('500')
  }
})

app.post('/sw-admin/reviews/save', requireAdminAuth, async (req, res) => {
  try {
    const { id, name, company, text } = req.body
    const rating = Number(req.body.rating)
    if (!String(name || '').trim() || !String(text || '').trim() || String(text).length > 1000 || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).send('نام، متن نظر و امتیاز را بررسی کنید')
    }
    let client = await Client.findOne({ name: String(name).trim(), company: String(company || '').trim() })
    if (!client) client = await Client.create({ name: String(name).trim(), company: String(company || '').trim() })
    const isPublished = req.body.isPublished === 'on'
    const values = { client: client._id, authorName: client.name, authorRole: String(company || '').trim(), text: String(text).trim(), rating, isApproved: isPublished, isPublished }
    if (id) {
      const review = await actions.change(req, Review, id, values, { returnDocument: 'after', runValidators: true })
      if (!review) return res.status(404).send('نظر پیدا نشد')
    } else {
      await actions.create(req, Review, values)
    }
    res.redirect('/sw-admin/reviews')
  } catch (err) {
    console.error('Review save error:', err)
    res.status(500).render('500')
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

    const review = await actions.change(req, Review, req.params.id, update, { returnDocument: 'after' })

    if (!review) {
      return res.status(404).json({ success: false, message: 'نظر پیدا نشد' })
    }

    res.json({ success: true, isApproved: review.isApproved, isPublished: review.isPublished })
  } catch (err) {
    console.error('Review status error:', err)
    res.status(500).json({ success: false, message: 'وضعیت نظر تغییر نکرد' })
  }
})

app.post('/sw-admin/reviews/:id/delete', requireAdminAuth, async (req, res) => {
  try {

    if (!await actions.remove(req, Review, req.params.id)) return res.status(404).send('موردی پیدا نشد.')
    res.redirect('/sw-admin/reviews')
  } catch (err) {
    res.status(500).render('500')
  }
})
app.post(['/sw-admin/packages/save', '/sw-admin/packages'], requireAdminAuth, async (req, res) => {
  const order = req.body?.order
  const hasOrder = order != null && order !== ''
  if (hasOrder && (!['string','number'].includes(typeof order) || !String(order).trim() || !Number.isSafeInteger(Number(order)))) {
    return res.status(400).send('ترتیب نمایش باید عدد صحیح باشد.')
  }
  const { id, name, slug, description, price, duration, category, features, isFeatured, sales, views, billingPeriod } = req.body || {}
  if ([price, sales, views].some(v => v != null && !['string', 'number'].includes(typeof v)) ||
      typeof name !== 'string' || !name.trim() || price == null || !String(price).trim() ||
      !Number.isFinite(Number(price)) || Number(price) < 0 ||
      [sales, views].some(n => n != null && (!Number.isSafeInteger(Number(n)) || Number(n) < 0)) ||
      (category && !Package.schema.path('category').enumValues.includes(category)) ||
      (billingPeriod && !['once','monthly','yearly'].includes(billingPeriod))) {
    return res.status(400).send('نام، قیمت، تعداد فروش و بازدید را بررسی کنید.')
  }
  if (id && !mongoose.isObjectIdOrHexString(id)) return res.status(400).send('شناسه نامعتبر است.')
  const item = id ? await Package.findById(id) : null
  if (id && !item) return res.status(404).render('404')
  const page = require('../controllers/page-fields')
  const address = await page.address(Package, item, req.body.pageSlug, name)
  const image = await page.cover(req.body, item)
  if (!address || !image || [slug, description, duration, features].some(v => v != null && typeof v !== 'string')) return res.status(422).send('نشانی یکتا، تصویر و متن بسته را بررسی کنید.')
  const fields = {
    ...address, ...image,
    ...(hasOrder ? {order:Number(order)} : {}),
    name: name.trim(), label: String(slug || '').trim(), description, price: Number(price), duration,
    category: category || undefined, billingPeriod:billingPeriod || item?.billingPeriod || 'once', sales, views,
    features: String(features || '').split('\n').map(f => f.trim()).filter(Boolean),
    isFeatured: isFeatured === 'on' || isFeatured === true
  }
  if (id) {
    if (!await actions.change(req, Package, id, fields)) return res.status(404).render('404')
  } else {
    await actions.create(req, Package, fields)
  }
  res.redirect('/sw-admin/packages')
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

    if (!await actions.remove(req, Package, req.params.id)) return res.status(404).send('موردی پیدا نشد.')

res.redirect('/sw-admin/packages')

}catch(err){

console.error(err)
res.status(500).render('500')

}

})

module.exports = app
