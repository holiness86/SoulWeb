const richText = require('../controllers/rich-text')
const mongoose   = require('mongoose')
const images = require('../image-service')
const fs         = require('fs')
const multer     = require('multer')
const uploadStorage = require('../upload-storage')
const User      = require('../models/user.model')
const Client    = require('../models/client.model')
const Activity  = require('../models/activity.model')
const Portfolio = require('../models/portfolio.model')
const BlogPost  = require('../models/blogPost.model')
const taxonomy = require('../controllers/category-options')
const Media     = require('../models/media.model')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const { toEnglishDigits } = require('../controllers/normalize')
const app = require('express').Router()

function coverParser(section, maxMiB) {
  return multer({
    storage: images.storage(uploadStorage.directory(section), section, maxMiB),
    limits: { fileSize: maxMiB * 1024 * 1024, files: 1, fields: 100 },
    fileFilter: (req, file, cb) => cb(images.raster.split(',').includes(file.mimetype) ? null : Error('Invalid image'), true)
  })
}
const upload = coverParser('portfolio', 5)
const blogUpload = coverParser('blog', 10)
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
      taxonomy.options('portfolio',{includeInactive:true})
    ])

    res.render('admin/Portfolio', {
      items,
      clients,
      categories,
      flash: req.flash('portfolio') || {}
    })

  } catch (err) {
    console.error('Portfolio Load Error:', err)
    res.status(500).render('500')
  }
})

// GET — فرم واحد افزودن/ویرایش نمونه کار
// اگر ?id=... ارسال شود یعنی حالت ویرایش، در غیر این‌صورت حالت افزودن جدید
app.get('/sw-admin/portfolio/form', requireAdminAuth, renderPortfolioForm)

async function renderPortfolioForm(req, res) {
  try {

    const id = req.params.id || req.query.id

    if (id && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).send('شناسه نمونه‌کار معتبر نیست')
    }

    const [clients, categories, foundItem] = await Promise.all([

      // لیست مشتری‌ها برای select
      Client.find({ isActive: true })
        .sort({ name: 1 })
        .lean(),

      // دسته‌های مخصوص پورتفولیو
      taxonomy.options('portfolio',{includeInactive:true}),

      // اگر id ارسال شده بود، نمونه کار مربوطه را بخوان؛ وگرنه null
      id
        ? Portfolio.findById(id)
            .populate('client', 'name company')
            .populate('project', 'title')
            .lean()
        : Promise.resolve(null)
    ])

    // اگر id ارسال شده بود ولی آیتمی پیدا نشد → خطای ۴۰۴
    if (id && !foundItem) {
      return res.status(404).send('نمونه‌کار پیدا نشد')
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
      categories:categories.filter(row=>row.isActive!==false||row.slug===foundItem?.category),
      flash    : req.flash('portfolio') || {}
    })

  } catch (err) {
    console.error('Portfolio Form Page Error:', err)
    res.status(500).render('500')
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

    const cases = caseFields(req.body)
    if (!cases) return rejectCoverForm(req,res,422,'متن مطالعه موردی را بررسی کنید')
    const address = await portfolioAddress(req.body, null)
    if (!address) return rejectCoverForm(req, res, 422, 'عنوان، نشانی یکتا، توضیحات و لینک پروژه را بررسی کنید.')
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
      ...address, ...cases,
      title          : (title || '').trim(),
      description    : richText(description),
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

    req.coverSaved = true
    await Activity.create({
      type        : 'project_created',
      title       : `نمونه کار «${(title || '').trim()}» به پورتفولیو اضافه شد`,
      icon        : 'bi-collection-fill',
      colorVariant: 'accent'
    })

    res.redirect('/sw-admin/portfolio')
  } catch (err) {
    await discardCover(req)
    console.error(err)
    res.status(500).render('500')
  }
})

app.post('/sw-admin/portfolio/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { isPublished } = req.body

    if (typeof isPublished !== 'boolean') {
      return res.status(400).json({ success: false, message: 'مقدار نامعتبر است' })
    }

    const item = await actions.change(req, Portfolio, req.params.id, { isPublished }, { returnDocument: 'after' })

    if (!item) {
      return res.status(404).json({ success: false, message: 'نمونه‌کار پیدا نشد' })
    }

    res.json({ success: true, isPublished: item.isPublished })
  } catch (err) {
    console.error('Portfolio status error:', err)
    res.status(500).json({ success: false, message: 'وضعیت نمونه‌کار تغییر نکرد' })
  }
})

// POST — update existing
app.post('/sw-admin/portfolio/:id/update' , requireAdminAuth , coverUpload(upload, 5, renderPortfolioForm), async (req, res) => {

  try {

    const portfolio = await Portfolio.findById(req.params.id)

    if(!portfolio){
      return rejectCoverForm(req, res, 404, 'پروژه پیدا نشد')
    }

    const {
      title, description, category,
      techStack, liveUrl, client, isFeatured, publish,
      seoKeywords, metaDescription
    } = req.body

    const cases = caseFields(req.body)
    if (!cases) return rejectCoverForm(req,res,422,'متن مطالعه موردی را بررسی کنید')
    const address = await portfolioAddress(req.body, portfolio)
    if (!address) return rejectCoverForm(req, res, 422, 'عنوان، نشانی یکتا، توضیحات و لینک پروژه را بررسی کنید.')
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

    portfolio.set({...address,...cases})
    portfolio.title = (title || '').trim()
    portfolio.description = richText(description)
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
    req.coverSaved = true

    res.redirect('/sw-admin/portfolio')

  } catch(err){
    await discardCover(req)
    console.error(err)
    res.status(500).render('500')
  }

})

// POST — publish (toggle draft → published)
app.post('/sw-admin/portfolio/:id/publish' , requireAdminAuth ,  async (req, res) => {
  try {
    if (!await actions.change(req, Portfolio, req.params.id, { isPublished: true })) return res.status(404).send('نمونه‌کار پیدا نشد.')
    res.redirect('/sw-admin/portfolio')
  } catch (err) {
    console.error(err)
    res.status(500).render('500')
  }
})

// POST — delete
app.post('/sw-admin/portfolio/:id/delete' , requireAdminAuth , async (req, res) => {
  try {

    if (!await actions.remove(req, Portfolio, req.params.id)) return res.status(404).send('موردی پیدا نشد.')
    res.redirect('/sw-admin/portfolio')
  } catch (err) {
    console.error(err)
    res.status(500).render('500')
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
      const videoCover = !req.file && typeof url === 'string' && /^\/uploads\/media\/[^/]+\.mp4$/i.test(url)
      if (!err && !tooLarge && !videoCover) return next()
      res.locals.uploadError = videoCover ? 'ویدیو نمی‌تواند تصویر شاخص باشد.' : tooLarge
        ? 'حجم تصویر باید کمتر از ' + maxMiB.toLocaleString('fa-IR') + ' مگابایت باشد.'
        : 'تصویر بارگذاری نشد. فایل را دوباره انتخاب کنید.'
      return await renderForm(req, res.status(400))
    } catch (error) {
      return next(error)
    }
  })
}

function updatedCover(req, directory, current) {
  if (req.file) return '/uploads/' + directory + '/' + req.file.filename
  const value = req.body.coverImage
  if (typeof value === 'string' && /^(?:\/(?!\/)|https?:\/\/)/i.test(value)) return value
  return req.body.removeCoverImage === '1' ? '' : current
}

async function discardCover(req) {
  if (req.file?.path && !req.coverSaved) await fs.promises.rm(req.file.path, { force: true }).catch(console.error)
}

async function rejectCoverForm(req, res, status, message) {
  await discardCover(req)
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
      error: { save_failed: 'مقاله ذخیره نشد', slug_taken: 'این نامک قبلاً استفاده شده است' }
    }
    const notice = req.query.error && notices.error[req.query.error]
        ? { type: 'error', message: notices.error[req.query.error] }
        : null
    res.render('admin/Blog', { posts, notice, categoryOptions:await taxonomy.options('blog',{includeInactive:true}) })
  } catch (err) {
    console.error('Blog page error:', err)
    res.status(500).render('500')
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
    res.status(500).json({ success: false, message: 'وضعیت مقاله تغییر نکرد' })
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
    res.status(500).render('500')
  }
})
// Compatibility for older cached forms. Every request is checked against its
// actual destination type by the auth middleware, including old service forms.
app.post(['/sw-admin/categories/add','/sw-admin/service-categories/add'], requireAdminAuth, async (req,res)=>{
  const rawType=req.body?.type
  const type=rawType===undefined?'service':rawType
  if(typeof type!=='string'||!Object.hasOwn(taxonomy.types,type))return res.status(422).json({ok:false,message:'نوع دسته بندی نامعتبر است.'})
  const result=await taxonomy.create(req,actions,type,req.body?.title)
  if(result.error)return res.status(422).json({ok:false,message:result.error})
  return res.json({ok:true,success:true,category:result.row})
})
app.get('/sw-admin/blog-form', requireAdminAuth, renderNewBlogForm)

async function renderNewBlogForm(req, res) {
  try {
    const authors = await User.find().select('name').sort({ name: 1 }).lean()
    const categories = await taxonomy.options('blog')

    res.render('admin/blog-form', {
      isEdit: false,
      item: {},   // آبجکت خالی تا item.title و بقیه خطا ندن
      authors,
      categories
    });
  } catch (err) {
    console.error(err);
    res.status(500).render('500');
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
    if (!post) return res.status(404).send('مقاله پیدا نشد');

    const authors = await User.find().select('name').sort({ name: 1 }).lean()
    const oldAuthorId = String(post.author || '')
    const matchingAuthor = mongoose.Types.ObjectId.isValid(oldAuthorId)
      ? authors.find(author => String(author._id) === oldAuthorId)
      : null
    const formItem = { ...post, author: matchingAuthor?.name || oldAuthorId }
    const categories = (await taxonomy.options('blog',{includeInactive:true})).filter(row=>row.isActive!==false||row.slug===post.category)

    res.render('admin/blog-form', {
      isEdit: true,
      item: formItem,
      authors,
      categories
    });
  } catch (err) {
    console.error(err);
    res.status(500).render('500');
  }
}

// ─────────────────────────────────────
// POST  ایجاد مقاله جدید
// ─────────────────────────────────────
app.post('/sw-admin/blog', requireAdminAuth, coverUpload(blogUpload, 10, renderNewBlogForm), async (req, res) => {
  try {
    const title = String(req.body.title || '').trim()
    const content = richText(req.body.content,false,true).trim()
    const excerpt = String(req.body.excerpt || '').trim()
    const category = req.body.category===undefined ? '' : req.body.category
    const author = await resolveBlogAuthorName(req.body.author)
    const coverImageAlt = String(req.body.coverImageAlt || '').trim()
    const tags = normalizeBlogTags(req.body['tags[]'] ?? req.body.tags)
    const readingTime = parseBlogReadingTime(req.body.readTime)
    const plannedDate=String(req.body.plannedDate||'').trim()
    if(plannedDate&&!require('../controllers/crm').validDateKey(plannedDate))return rejectCoverForm(req,res,400,'تاریخ برنامه محتوا معتبر نیست')

    if(typeof category!=='string'||(category && !await taxonomy.allowed('blog',category)))return rejectCoverForm(req,res,422,'دسته بندی را از فهرست انتخاب کنید.')
    if (!title) return rejectCoverForm(req, res, 400, 'عنوان مقاله را وارد کنید')
    if (!hasBlogBodyContent(content)) return rejectCoverForm(req, res, 400, 'متن مقاله را وارد کنید')
    if (!author) return rejectCoverForm(req, res, 400, 'نویسنده را از فهرست انتخاب کنید')
    if (excerpt.length > 300) return rejectCoverForm(req, res, 400, 'خلاصهٔ مقاله را در حداکثر ۳۰۰ نویسه بنویسید')
    if (coverImageAlt.length > 200) return rejectCoverForm(req, res, 400, 'متن جایگزین را در حداکثر ۲۰۰ نویسه بنویسید')
    if (readingTime === null) return rejectCoverForm(req, res, 400, 'زمان مطالعه را بین ۱ تا ۹۹۹ دقیقه وارد کنید')

    const newPost = new BlogPost({
      title,
      slug: await uniqueBlogPostSlug(req.body.slug || title),
      excerpt,
      body: content,
      category,
      author,
      tags,
      readingTime, plannedDate:plannedDate||undefined,
      status: req.body.publish === '1' ? 'published' : 'draft',
      coverImage: updatedCover(req, 'blog', undefined),
      coverImageAlt
    });

    await actions.save(req, newPost);
    req.coverSaved = true
    res.redirect('/sw-admin/blog?success=created');
  } catch (err) {
    console.error(err);
    if (err.code === 11000) return rejectCoverForm(req, res, 409, 'این نامک تکراری است. نامک دیگری انتخاب کنید')
    return rejectCoverForm(req, res, 500, 'مقاله ذخیره نشد. فرم را بررسی کنید')
  }
});
// ─────────────────────────────────────
// POST  ویرایش مقاله
// ─────────────────────────────────────
app.post('/sw-admin/blog/:id/update', requireAdminAuth, coverUpload(blogUpload, 10, renderEditBlogForm), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return rejectCoverForm(req, res, 400, 'شناسه مقاله معتبر نیست')
    const title = String(req.body.title || '').trim()
    const content = richText(req.body.content,false,true).trim()
    const excerpt = String(req.body.excerpt || '').trim()
    const category = req.body.category===undefined ? '' : req.body.category
    const authorSelection = String(req.body.author || '').trim()
    const resolvedAuthor = await resolveBlogAuthorName(authorSelection)
    const coverImageAlt = String(req.body.coverImageAlt || '').trim()
    const tags = normalizeBlogTags(req.body['tags[]'] ?? req.body.tags)
    const readingTime = parseBlogReadingTime(req.body.readTime)
    const plannedDate=String(req.body.plannedDate||'').trim()
    if(plannedDate&&!require('../controllers/crm').validDateKey(plannedDate))return rejectCoverForm(req,res,400,'تاریخ برنامه محتوا معتبر نیست')

    const post = await BlogPost.findById(req.params.id);
    if (!post) return rejectCoverForm(req, res, 404, 'مقاله پیدا نشد')
    const author = resolvedAuthor || (authorSelection === String(post.author || '').trim() ? authorSelection : '')
    if(typeof category!=='string'||(category && !await taxonomy.allowed('blog',category,post.category)))return rejectCoverForm(req,res,422,'دسته بندی را از فهرست انتخاب کنید.')
    if (!title) return rejectCoverForm(req, res, 400, 'عنوان مقاله را وارد کنید')
    if (!hasBlogBodyContent(content)) return rejectCoverForm(req, res, 400, 'متن مقاله را وارد کنید')
    if (!author) return rejectCoverForm(req, res, 400, 'نویسنده را از فهرست انتخاب کنید')
    if (excerpt.length > 300) return rejectCoverForm(req, res, 400, 'خلاصهٔ مقاله را در حداکثر ۳۰۰ نویسه بنویسید')
    if (coverImageAlt.length > 200) return rejectCoverForm(req, res, 400, 'متن جایگزین را در حداکثر ۲۰۰ نویسه بنویسید')
    if (readingTime === null) return rejectCoverForm(req, res, 400, 'زمان مطالعه را بین ۱ تا ۹۹۹ دقیقه وارد کنید')

    post.slug = await uniqueBlogPostSlug(req.body.slug || title, post._id)
    post.title = title;
    post.excerpt = excerpt;
    post.body = content;
    post.category = category;
    post.author = author;
    post.tags = tags;
    post.readingTime = readingTime;
    if(req.body.plannedDate!==undefined)post.plannedDate=plannedDate||undefined;
    if (req.body.publish === '1') post.status = 'published'
    else if (req.body.publish === '0') post.status = 'draft'
    post.coverImageAlt = coverImageAlt;

    post.coverImage = updatedCover(req, 'blog', post.coverImage);
    await actions.save(req, post);
    req.coverSaved = true
    res.redirect('/sw-admin/blog?success=updated');
  } catch (err) {
    console.error(err);
    if (err.code === 11000) return rejectCoverForm(req, res, 409, 'این نامک تکراری است. نامک دیگری انتخاب کنید')
    return rejectCoverForm(req, res, 500, 'تغییرات مقاله ذخیره نشد')
  }
});

module.exports = app

function caseFields(body) {
  const out = {}
  for (const key of ['caseProblem','caseSolution','caseOutcome']) {
    if(body[key] == null)continue
    if(typeof body[key]!=='string'||body[key].length>2000)return null
    out[key]=body[key].trim()
  }
  return out
}

async function portfolioAddress(body, item) {
  const { title, liveUrl, metaDescription, coverImageAlt, techStack, client, category } = body
  if ([category, body.seoKeywords, body.description, metaDescription, coverImageAlt, client].some(v => v != null && typeof v !== 'string')) return null
  if (techStack && ![techStack].flat().every(v => typeof v === 'string')) return null
  if (client && (!mongoose.isObjectIdOrHexString(client) || !await Client.exists({ _id: client }))) return null
  if (!await taxonomy.allowed('portfolio',category||'web',item?.category)) return null
  if (typeof title !== 'string' || !title.trim() || metaDescription?.length > 160 || coverImageAlt?.length > 200) return null
  if (liveUrl && (typeof liveUrl !== 'string' || !URL.canParse(liveUrl) || !/^https?:\/\//i.test(liveUrl))) return null
  return require('../controllers/page-fields').address(Portfolio, item, body.pageSlug, title)
}
