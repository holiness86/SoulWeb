const Category = require('../models/category')
const BlogPost = require('../models/blogPost.model')
const Portfolio = require('../models/portfolio.model')
const { randomUUID } = require('node:crypto')

// Keep legacy string references and built-in portfolio keys intact. Registered
// category titles may change; their slugs never do.
const portfolioDefaults = Object.freeze({web:'طراحی وب',store:'فروشگاه',ui_ux:'رابط و تجربه کاربری',webapp:'اپلیکیشن وب',branding:'برندینگ',other:'سایر'})
const types = Object.freeze({service:'خدمات و پروژه ها', project:'پروژه', portfolio:'نمونه کار', blog:'وبلاگ'})
const maxTitle = 60
const validKey = key => typeof key === 'string' && key.trim() && key.length <= 300

function mergeOptions(rows = [], keys = [], type, includeInactive = false) {
  const registered = new Map(rows.filter(row => validKey(row.slug)).map(row => [row.slug,row]))
  const defaults = type === 'portfolio' ? portfolioDefaults : {}
  const result = []
  for (const row of registered.values()) {
    if (includeInactive || row.isActive !== false) result.push({...row,type,legacy:false})
  }
  for (const slug of new Set([...Object.keys(defaults),...keys])) {
    if (!validKey(slug) || registered.has(slug)) continue
    result.push({slug,title:Object.hasOwn(defaults,slug)?defaults[slug]:slug,type,legacy:true,isActive:true})
  }
  return result
}
async function options(type,{includeInactive=false}={}) {
  if (!Object.hasOwn(types,type)) return []
  const Model = type==='blog'?BlogPost:type==='portfolio'?Portfolio:null
  const [rows,keys]=await Promise.all([
    Category.find({type}).sort({order:1,title:1,_id:1}).select('title slug type order isActive icon color gradient').lean(),
    Model?Model.distinct('category'): []
  ])
  return mergeOptions(rows,keys,type,includeInactive)
}
async function allowed(type,key,current) {
  if(typeof key!=='string')return false
  if(key === current && validKey(key))return true
  return validKey(key) && (await options(type)).some(row=>row.slug===key)
}
async function create(req, actions, type, rawTitle, legacySlug) {
  const title=typeof rawTitle==='string'?rawTitle.trim():''
  if(!Object.hasOwn(types,type)||!title||title.length>maxTitle)return {error:'نوع و عنوان دسته بندی را بررسی کنید.'}
  const all=await options(type,{includeInactive:true})
  const existing=all.find(row=>!row.legacy&&row.title===title)
  if(legacySlug!==undefined && (typeof legacySlug!=='string'||!all.some(row=>row.legacy&&row.slug===legacySlug)))return {error:'این دسته قدیمی برای ثبت در دسترس نیست.'}
  if(existing && legacySlug===undefined) return existing.isActive===false ? {error:'این دسته غیرفعال است.'}:{row:existing}
  const legacy=legacySlug===undefined?all.find(row=>row.legacy&&row.title===title):all.find(row=>row.legacy&&row.slug===legacySlug)
  // Adoption is explicit (or an exact existing legacy title): no content rewrite.
  const slug=legacy?.slug||randomUUID()
  try {
    const row=await actions.create(req,Category,{title,type,slug})
    return {row}
  } catch(err) {
    if(err.code!==11000)throw err
    const row=await Category.findOne({type,slug}).lean()
    return row?{row}:{error:'این دسته قبلا ثبت شده است.'}
  }
}
function label(options,key) { return options.find(row=>row.slug===key)?.title || key || '' }

module.exports={types,maxTitle,portfolioDefaults,mergeOptions,options,allowed,create,label}
