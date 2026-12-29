const push = require('../push')
const Ticket    = require('../models/Ticket.model')
const Activity  = require('../models/activity.model')
const Portfolio = require('../models/portfolio.model')
const Review    = require('../models/review.model')
const Package   = require('../models/package.model')
const BlogPost  = require('../models/blogPost.model')
const siteSettings = require('../controllers/site-settings')
const marketing = require('./marketing')
exports.home = async (req, res) => {
  const [portfolio, packages, reviews, siteSetting, portfolioCategories] = await Promise.all([
    Portfolio.find({ isPublished: true }).select('slug title description category coverImage coverImageAlt liveUrl').sort({ order: 1 }).lean(),
    Package.find({ isActive: true }).select('slug name description price billingPeriod category duration coverImage coverImageAlt features isFeatured').sort({ order: 1, createdAt: -1 }).lean(),
    Review.find({ isPublished: true, isApproved: true }).select('rating text authorName authorRole').sort({ isFeatured: -1, createdAt: -1 }).limit(6).lean(),
    siteSettings(),
    require('../models/category').find({ type: 'portfolio', isActive: true }).sort({ order: 1 }).select('title slug').lean()
  ]);

  if (req.method === 'GET') void marketing.view('home').catch(()=>{})
  res.render('index', {
    portfolio,
    packages, reviews, portfolioCategories,
    siteSetting
  });
}

exports.contact = async (req, res) => {
  function respond(status, message) {
    if (!req.get('accept')?.includes('text/html')) return res.status(status).json({ success: status === 200, message })
    req.flash('contact', message)
    return res.redirect(303, '/contact#consult')
  }
  try {
    const { name, email, phone, subject, body = req.body?.message, department, projectType } = req.body || {}
    if (![name, email, body, phone].every(value => typeof value === 'string' && value.trim()) ||
        name.length > 100 || email.length > 254 || body.length > 5000 || !/^[+0-9۰-۹٠-٩ ()-]{7,20}$/.test(phone) ||
        !Ticket.schema.path('department').enumValues.includes(department || 'general') ||
        (subject != null && (typeof subject !== 'string' || subject.length > 200)) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return respond(400, 'نام، شماره تماس، ایمیل و متن پیام را بررسی کنید.')
    }
    const projects = new Map([
      ['dedicated', 'توسعه اختصاصی'], ['ecommerce', 'فروشگاه آنلاین'],
      ['wordpress', 'وب‌سایت وردپرس'], ['uiux', 'طراحی رابط کاربری']
    ])
    if (typeof projectType === 'string' && /^service:[a-f0-9]{24}$/i.test(projectType)) {
      const service = await require('../models/service.model').findOne({ published:true, _id: projectType.slice(8) }).select('title').lean()
      if (service) projects.set(projectType, service.title)
    }
    const landingKey = await marketing.validateLanding(req.body.landingKey)
    const ticket = await Ticket.create({
      assignedTo: await require('./ticket-access').responsible(department),
      requesterName : name,
      requesterEmail: email,
      requesterPhone: phone  || '',
      subject       : subject || projects.get(projectType) || 'بدون موضوع',
      department    : department || 'general',
      priority      : 'medium',
      status        : 'open',
      source        : 'contact_form', landingKey,
      messages: [{
        sender : 'client',
        body
      }]
    })
    await push.ticket(ticket)

    await Activity.create({
      type        : 'ticket_created',
      title       : `تیکت جدید از ${name}`,
      icon        : 'bi-ticket-detailed-fill',
      colorVariant: 'warning'
    }).catch(error => console.warn('Ticket activity failed', error.name))

    respond(200, 'از ارتباط شما متشکریم. پیام دریافت شد.')
  } catch (err) {
    respond(500, 'پیام ثبت نشد. لطفا دوباره تلاش کنید.')
  }
}

const richText = require('./rich-text')
exports.blog = async (req, res, next) => {
  const filter = { status: 'published' }
  const siteSetting = await siteSettings()
  if (!req.params.slug) {
    const limit=12
    const total=await BlogPost.countDocuments(filter)
    const pages=Math.max(1,Math.ceil(total/limit))
    const page=Math.max(1,Math.min(pages,Number.parseInt(req.query.page,10)||1))
    const posts=await BlogPost.find(filter).select('title slug excerpt coverImage coverImageAlt publishedAt createdAt').sort({publishedAt:-1,createdAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).lean()
    if(page>1)res.locals.pagePath='/blog?page='+page
    return res.render('blog',{posts,post:null,siteSetting,page,pages})
  }
  const post = await BlogPost.findOneAndUpdate({ ...filter, slug: req.params.slug }, { $inc: { views: 1 } }, { returnDocument: 'after' }).lean()
  if (!post) return next()
  if(req.method==='GET') void marketing.view('blog:'+post._id).catch(()=>{})
  post.body = richText(post.body)
  res.render('blog', { post, siteSetting })
}
