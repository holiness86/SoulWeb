const push = require('../push')
const Ticket    = require('../models/Ticket.model')
const Activity  = require('../models/activity.model')
const Portfolio = require('../models/portfolio.model')
const Review    = require('../models/review.model')
const Package   = require('../models/package.model')
const BlogPost  = require('../models/blogPost.model')
const siteSettings = require('../controllers/site-settings')
const marketing = require('./marketing')
const {contactDraft,validateContact,selectedPackage}=require('./consultation')
exports.home = async (req, res) => {
  const [portfolio, packages, reviews, siteSetting, portfolioCategories] = await Promise.all([
    Portfolio.find({ isPublished: true }).select('slug title description category coverImage coverImageAlt liveUrl').sort({ isFeatured: -1, order: 1, _id: 1 }).limit(9).lean(),
    Package.find({ isActive: true }).select('slug name label description price billingPeriod category duration coverImage coverImageAlt features isFeatured').sort({ order: 1, createdAt: 1, _id: 1 }).lean(),
    Review.find({ isPublished: true, isApproved: true }).select('rating text authorName authorRole').sort({ isFeatured: -1, createdAt: -1 }).limit(6).lean(),
    siteSettings(),
    require('../models/category').find({ type: 'portfolio' }).sort({ order: 1 }).select('title slug').lean()
  ]);

  if (req.method === 'GET') void marketing.view('home').catch(()=>{})
  res.render('index', {
    portfolio,
    packages, reviews, portfolioCategories,
    siteSetting
  });
}

exports.contact = async (req, res) => {
  const draft=contactDraft(req.body||{})
  function respond(status, message, reference='') {
    const success=status===200
    if (!req.get('accept')?.includes('text/html')) return res.status(status).json({ success, message, ...(reference?{reference}:{}) })
    // Only keep bounded form values in the existing, one-use session flash; never in the URL.
    req.flash('contact', {message,state:success?'success':'error',reference,...(!success?{draft}:{})})
    return res.redirect(303, '/contact#consult')
  }
  try {
    const input=validateContact(req.body||{})
    const {subject,department}=req.body||{}
    if (!input || !Ticket.schema.path('department').enumValues.includes(department || 'sales') ||
        (subject != null && (typeof subject !== 'string'||subject.length>200))) {
      return respond(400,'لطفا نام، شماره تماس، شرح پروژه و در صورت وارد کردن، نشانی ایمیل را بررسی کنید.')
    }
    const privacyConsent = require('./public-consent').receipt(req.body, 'contact')
    if (!privacyConsent) return respond(400,'برای ارسال، رضایت ثبت اطلاعات را تأیید کنید. اگر فرم قدیمی است صفحه را تازه کنید.')
    const {name,email,phone,projectType,message:body}=input
    const projects = new Map([
      ['dedicated', 'توسعه اختصاصی'], ['ecommerce', 'فروشگاه آنلاین'],
      ['wordpress', 'وب‌سایت وردپرس'], ['uiux', 'طراحی رابط کاربری']
    ])
    if (typeof projectType === 'string' && /^service:[a-f0-9]{24}$/i.test(projectType)) {
      const service = await require('../models/service.model').findOne({ published:true, _id: projectType.slice(8) }).select('title').lean()
      if (!service) return respond(400,'خدمت انتخاب شده دیگر در دسترس نیست. لطفا انتخاب خود را بررسی کنید.')
      projects.set(projectType, service.title)
    }
    const plan = input.package ? await selectedPackage(input.package) : null
    if(input.package && !plan) return respond(400,'پکیج انتخاب شده دیگر در دسترس نیست. لطفا انتخاب خود را بررسی کنید.')
    const landingKey = await marketing.validateLanding(input.landingKey)
    const ticket = await Ticket.create({
      assignedTo: await require('./ticket-access').responsible(department || 'sales'),
      requesterName : name,
      requesterEmail: email,
      requesterPhone: phone  || '',
      subject       : subject?.trim() || (plan ? ('مشاوره پکیج: '+plan.name).slice(0,200) : projects.get(projectType) || 'درخواست مشاوره'),
      department    : department || 'sales',
      priority      : 'medium',
      status        : 'open',
      source        : 'contact_form', landingKey, privacyConsent,
      messages: [{
        sender : 'client',
        body: plan && projects.has(projectType) ? body+'\n\nخدمت انتخابی: '+projects.get(projectType) : body
      }]
    })
    try { await push.ticket(ticket) }
    catch (error) { console.warn('Ticket notification failed', error.name) }

    await Activity.create({
      type: 'ticket_created', relatedModel: 'Ticket', relatedId: ticket._id,
      title       : `تیکت جدید از ${name}`,
      icon        : 'bi-ticket-detailed-fill',
      colorVariant: 'warning'
    }).catch(error => console.warn('Ticket activity failed', error.name))

    respond(200, 'از ارتباط شما سپاسگزاریم. درخواست شما دریافت شد.',ticket.ticketNo || '')
  } catch (err) {
    respond(500, 'ثبت درخواست امکان پذیر نبود. لطفا دوباره تلاش کنید.')
  }
}

const richText = require('./rich-text')
const taxonomy = require('./category-options')
exports.blog = async (req, res, next) => {
  const filter = { status: 'published' }
  const siteSetting = await siteSettings()
  if (!req.params.slug) {
    const author = typeof req.query.author === 'string' ? req.query.author : ''
    if (author) filter.author = author
    const [rows,keys]=await Promise.all([
      require('../models/category').find({type:'blog'}).select('slug title isActive').lean(),
      BlogPost.distinct('category',filter)
    ])
    const categoryOptions=taxonomy.mergeOptions(rows,keys,'blog',true).filter(row=>keys.includes(row.slug))
    const category=typeof req.query.category==='string'&&categoryOptions.some(row=>row.slug===req.query.category)?req.query.category:''
    if(category)filter.category=category
    const limit=12
    const total=await BlogPost.countDocuments(filter)
    if (author && !total) return next()
    const pages=Math.max(1,Math.ceil(total/limit))
    const page=Math.max(1,Math.min(pages,Number.parseInt(req.query.page,10)||1))
    const posts=await BlogPost.find(filter).select('title slug excerpt coverImage coverImageAlt category publishedAt createdAt').sort({publishedAt:-1,createdAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).lean()
    const pageUrl=n=>{const params=new URLSearchParams();if(author)params.set('author',author);if(category)params.set('category',category);if(n>1)params.set('page',String(n));return '/blog'+(params.size?'?'+params:'')}
    res.locals.pagePath=pageUrl(page)
    if(category)res.locals.robotsDirective='noindex,follow'
    if(req.method==='GET')void marketing.view('blog-index').catch(()=>{})
    return res.render('blog',{posts,author,post:null,siteSetting,page,pages,category,categoryOptions,pageUrl})
  }
  const match = {...filter,slug:req.params.slug}
  // A visit is not an editorial change; preserve the real last-modified date for the sitemap.
  const post = await (req.method==='HEAD' ? BlogPost.findOne(match) : BlogPost.findOneAndUpdate(match, { $inc: { views: 1 } }, { returnDocument: 'after', timestamps:false })).lean()
  if (!post) return next()
  if(req.method==='GET') void marketing.view('blog:'+post._id).catch(()=>{})
  post.body = richText(post.body,true,true,post.coverImage)
  const commentView = await require('./content-comments').publicView(req, res, 'blog', post)
  res.locals.pagePath = '/blog/' + encodeURIComponent(post.slug)
  const topics = []
  if (post.category) topics.push({ category: post.category })
  if (post.tags?.length) topics.push({ tags: { $in: post.tags } })
  const related = []
  async function addPosts(criteria) {
    const items = await BlogPost.find({
      ...filter, ...criteria, _id: { $nin: [post._id, ...related.map(item => item._id)] }
    }).select('title slug excerpt coverImage coverImageAlt publishedAt createdAt')
      .sort({ publishedAt: -1, createdAt: -1, _id: -1 }).limit(3 - related.length).lean()
    related.push(...items)
  }
  try {
    if (topics.length) await addPosts({ $or: topics })
    if (related.length < 3) await addPosts({})
  } catch {
    // Recommendations are optional. Keep the article available on a lookup failure.
  }
  const categoryRow=post.category?await require('../models/category').findOne({type:'blog',slug:post.category}).select('title').lean():null
  res.render('blog', { post, related, siteSetting, commentView, categoryLabel:categoryRow?.title||post.category||'' })
}
