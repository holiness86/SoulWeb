const Service = require('../models/service.model')
const Team = require('../models/teamMember.model')
const siteSettings = require('./site-settings')
const { presentService } = require('./brand-copy')
const portfolio = require('./portfolio-directory')
const Portfolio = require('../models/portfolio.model')
const Category = require('../models/category')
const sections = {
  services: [Service, { published: true }, 'خدمات', '/services', 'title summary description icon coverImage coverImageAlt legacyKey deliverables process category portfolioCategory'],
  packages: [require('../models/package.model'), { isActive: true }, 'پکیج ها', '/#packages', 'name description label features price billingPeriod duration category coverImage coverImageAlt'],
  portfolio: [require('../models/portfolio.model'), { isPublished: true }, 'نمونه کارها', '/portfolio', 'title description caseProblem caseSolution caseOutcome metaDescription seoKeywords category techStack coverImage coverImageAlt images liveUrl'],
  team: [Team, { published: true, removed: { $ne: true } }, 'اعضای تیم', '/about#team', 'name position bio image skills contacts']
}

exports.paths = Object.keys(sections).map(key => '/' + key + '/:slug')
exports.navigation = async (req, res, next) => {
  const fields = req.path === '/' || /^\/services\/?$/i.test(req.path)
    ? 'slug title summary icon coverImage coverImageAlt legacyKey category' : 'slug title icon legacyKey'
  res.locals.services = (await Service.find({ published: true }).sort({ order: 1, _id: 1 })
    .select(fields).lean()).map(presentService)
  next()
}

exports.detail = async (req, res, next) => {
  const kind = req.path.split('/')[1].toLowerCase()
  const [Model, visible, label, listUrl, fields] = sections[kind]
  const slug = req.params.slug
  const storedItem = await Model.findOne({ ...visible, $or: [{ slug }, { aliases: slug }] }).select('slug ' + fields).lean()
  if (!storedItem) return next()
  const item = kind === 'services' ? presentService(storedItem) : storedItem
  const prefix = '/' + kind + '/'
  if (slug !== item.slug) return res.redirect(301, prefix + encodeURIComponent(item.slug))
  const others = category => Model.find({ ...visible, ...category, _id: { $ne: item._id } })
    .select(kind === 'team' ? 'slug name position' : 'slug ' + (item.name ? 'name' : 'title')).sort(kind === 'packages' ? { order: 1, createdAt: 1, _id: 1 } : { order: 1, _id: 1 }).limit(3).lean()
  const [siteSetting, related, relatedProjects, relatedServices, categoryRows] = await Promise.all([
    siteSettings(), others(item.category ? { category: item.category } : {}),
    kind==='services' && item.portfolioCategory
      ? Portfolio.find({...portfolio.visible,category:item.portfolioCategory}).select(portfolio.cardFields).sort(portfolio.order).limit(3).lean() : [],
    kind==='portfolio' && item.category
      ? Service.find({published:true,portfolioCategory:item.category}).select('slug title summary icon').sort({order:1,_id:1}).limit(4).lean().then(rows=>rows.map(presentService)) : [],
    kind==='portfolio' || (kind==='services'&&item.portfolioCategory)
      ? Category.find({type:'portfolio',slug:kind==='portfolio'?item.category:item.portfolioCategory}).select('slug title').lean() : []
  ])
  const categoryKey=kind==='portfolio'?item.category:item.portfolioCategory
  const categoryLabel=categoryKey?portfolio.categories(categoryRows,[categoryKey])[0]?.title:''
  const relatedInCategory=related.length

  if (item.category && related.length < 3) {
    related.push(...(await others({ category: { $ne: item.category } })).slice(0, 3 - related.length))
  }
  const title = item.title || item.name
  const image = Team.safeImage(item.coverImage || item.image || '')
  const description = item.metaDescription || item.summary || item.bio || item.description || item.position || title
  const landingKey = kind + ':' + item._id
  if(req.method==='GET') void require('./marketing').view(landingKey).catch(()=>{})
  const query = kind === 'services' ? '?service=' + encodeURIComponent(item.legacyKey || slug)
    : kind === 'packages' ? '?package=' + encodeURIComponent(item.slug) : ''
  const commentView = kind === 'portfolio' ? await require('./content-comments').publicView(req, res, kind, item) : null
  res.render(kind === 'team' ? 'team-profile' : 'detail', {
    kind, prefix, label, listUrl, title, image, item, related, siteSetting, relatedProjects, relatedServices, categoryLabel, relatedInCategory, commentView,
    contactHref: Team.contactHref, safeImage: Team.safeImage,
    consult: '/contact' + query + (query?'&':'?') + 'landing=' + encodeURIComponent(landingKey) + '#consult',
    pageDescription: description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || title,
    pagePath: prefix + encodeURIComponent(item.slug), socialImage: image, socialAlt: item.coverImageAlt || title
  })
}
