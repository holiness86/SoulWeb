const router=require('express').Router()
const {requireAdminAuth}=require('../middlewares/auth')
const marketing=require('../controllers/marketing')
const Metric=require('../models/landingMetric.model')
const Ticket=require('../models/Ticket.model')
const {dateKey}=require('../controllers/crm')
const settings=require('../controllers/site-settings')
async function origin(req,res) {
 const s=await settings()
 return marketing.resolveSiteOrigin(s?.siteUrl,res.locals.origin)
}
router.get('/robots.txt',async(req,res)=>{
 const base=await origin(req,res)
 res.type('text/plain').send('User-agent: *\nDisallow: /sw-admin\nDisallow: /api\nDisallow: /clients/portal\nSitemap: '+base+'/sitemap.xml\n')
})
router.get('/sitemap.xml',async(req,res)=>{
 const base=await origin(req,res)
 const rows=await marketing.urls(base)
 res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+rows.map(r=>'<url><loc>'+marketing.xmlEscape(r.loc)+'</loc>'+(r.lastmod?'<lastmod>'+r.lastmod+'</lastmod>':'')+'</url>').join('')+'</urlset>')
})
router.get('/sw-admin/reports/marketing',requireAdminAuth,async(req,res)=>{
 const now=new Date(), start=new Date(now.getTime()-29*86400000), date=dateKey(start)
 const startAt=new Date(date+'T00:00:00+03:30')
 const [views,tickets]=await Promise.all([
  Metric.aggregate([{$match:{day:{$gte:date}}},{$group:{_id:'$key',views:{$sum:'$views'}}}]),
  Ticket.aggregate([{$match:{source:'contact_form',landingKey:{$type:'string'},createdAt:{$gte:startAt}}},{$group:{_id:'$landingKey',leads:{$sum:1}}}])
 ])
 const rows=new Map(views.map(r=>[r._id,{key:r._id,views:r.views,leads:0}]))
 for(const t of tickets){if(!rows.has(t._id))rows.set(t._id,{key:t._id,views:0,leads:0});rows.get(t._id).leads=t.leads}
 const items=await Promise.all([...rows.values()].map(async row=>{
  if(marketing.fixedLandings.has(row.key))return {...row,title:marketing.fixedLandings.get(row.key)}
  const [kind,id]=row.key.split(':'), found=marketing.modelFor(kind)
  const item=found&&await found[0].findById(id).select('title name').lean()
  return {...row,title:item?.title||item?.name||'صفحه حذف شده'}
 }))
 res.render('admin/Marketing',{items:items.sort((a,b)=>b.views-a.views)})
})
module.exports=router
