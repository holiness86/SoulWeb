const Portfolio = require('../models/portfolio.model')
const Category = require('../models/category')

const defaultCategories = {web:'طراحی وب',store:'فروشگاه',ui_ux:'رابط و تجربه کاربری',webapp:'اپلیکیشن وب',branding:'برندینگ',other:'سایر'}
const visible = {isPublished:true, slug:{$type:'string',$gt:''}}
const cardFields = 'slug title description category coverImage coverImageAlt liveUrl'
const order = {isFeatured:-1,order:1,_id:1}

function categories(rows=[], keys=[]) {
  const labels = new Map(Object.entries(defaultCategories))
  for (const row of rows) labels.set(row.slug,row.title)
  return keys.filter(key=>typeof key==='string'&&key.trim()).map(key=>({slug:key,title:labels.get(key)||key}))
}
async function categoryOptions() {
  const [rows,keys] = await Promise.all([
    Category.find({type:'portfolio',isActive:true}).sort({order:1,_id:1}).select('slug title').lean(),
    Portfolio.distinct('category',visible)
  ])
  return categories(rows,[...new Set([...rows.map(row=>row.slug),...Object.keys(defaultCategories),...keys])])
}
function filters(query, options) {
  const category = typeof query.category==='string'&&options.some(row=>row.slug===query.category)?query.category:''
  const q = typeof query.q==='string'?query.q.trim().slice(0,80):''
  const requestedPage = typeof query.page==='string'&&/^\d{1,9}$/.test(query.page)?Math.max(1,Number(query.page)):1
  const filter = {...visible}
  if(category) filter.category=category
  if(q) filter.title={$regex:q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}
  return {category,q,requestedPage,filter}
}
function directoryUrl(category='',q='',page=1) {
  const params=new URLSearchParams()
  if(category)params.set('category',category)
  if(q)params.set('q',q)
  if(page>1)params.set('page',String(page))
  return '/portfolio'+(params.size?'?'+params:'')
}
async function listing(query) {
  const [rows,keys]=await Promise.all([
    Category.find({type:'portfolio'}).sort({order:1,_id:1}).select('slug title').lean(),
    Portfolio.distinct('category',visible)
  ])
  const options=categories(rows,keys)
  const {category,q,requestedPage,filter}=filters(query,options)
  const total=await Portfolio.countDocuments(filter)
  const limit=12,pages=Math.max(1,Math.ceil(total/limit)),page=Math.min(requestedPage,pages)
  const projects=await Portfolio.find(filter).select(cardFields).sort(order).skip((page-1)*limit).limit(limit).lean()
  return {projects,options,category,q,total,page,pages,directoryUrl,pagePath:directoryUrl(category,q,page)}
}
module.exports={visible,cardFields,order,categories,categoryOptions,filters,directoryUrl,listing}
