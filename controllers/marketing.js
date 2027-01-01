const {dateKey}=require('./crm')
const definitions={
 services:['service.model',{published:true}],
 packages:['package.model',{isActive:true}],
 portfolio:['portfolio.model',{isPublished:true}],
 team:['teamMember.model',{published:true,removed:{$ne:true}}],
 blog:['blogPost.model',{status:'published'}]
}
function safeOrigin(value) {
 try {const url=new URL(value);return ['http:','https:'].includes(url.protocol)?url.origin:null}catch{return null}
}
function resolveSiteOrigin(value, fallback='https://soulweb.ir') {
 const base=safeOrigin(fallback)||'https://soulweb.ir'
 const candidate=safeOrigin(value)
 const loopback=origin=>/^(localhost|127\.|\[::1\])/.test(new URL(origin).hostname)
 // A local placeholder must never become the public canonical URL.
 return candidate&&(!loopback(candidate)||loopback(base))?candidate:base
}
function xmlEscape(value) {
 return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
}
const fixedLandings = new Map([['home','صفحه اصلی'],['services-index','فهرست خدمات'],['portfolio-index','فهرست نمونه کارها'],['about','درباره ما'],['blog-index','فهرست مقالات']])
function landingKey(value) {
 if(fixedLandings.has(value))return value
 return typeof value==='string'&&/^(services|packages|portfolio|team|blog):[a-f0-9]{24}$/.test(value)?value:null
}
function modelFor(kind) {
 const entry=definitions[kind];return entry?[require('../models/'+entry[0]),entry[1]]:null
}
async function validateLanding(value) {
 const key=landingKey(value)
 if(!key||fixedLandings.has(key))return key
 const [kind,id]=key.split(':')
 const [Model,filter]=modelFor(kind)
 return await Model.exists({_id:id,...filter})?key:null
}
async function view(key) {
 if(!landingKey(key))return
 const Metric=require('../models/landingMetric.model')
 try { await Metric.updateOne({key,day:dateKey()},{$inc:{views:1}},{upsert:true}) } catch(error) {
   if(error.code===11000) await Metric.updateOne({key,day:dateKey()},{$inc:{views:1}}).catch(()=>{})
 }
}
async function urls(origin) {
 const fixed=['/','/about','/services','/portfolio','/contact','/blog','/privacy','/terms'].map(path=>({loc:origin+path}))
 const groups=await Promise.all(Object.keys(definitions).map(async kind=>{
   const [Model,filter]=modelFor(kind)
   const rows=await Model.find({...filter,slug:{$type:'string',$gt:''}}).select('slug updatedAt').lean()
   return rows.map(row=>({loc:origin+'/'+kind+'/'+encodeURIComponent(row.slug),lastmod:row.updatedAt&&new Date(row.updatedAt).toISOString().slice(0,10)}))
 }))
 return fixed.concat(...groups)
}
module.exports={fixedLandings,safeOrigin,resolveSiteOrigin,xmlEscape,landingKey,validateLanding,view,urls,modelFor}
