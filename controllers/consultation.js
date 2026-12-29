const Package=require('../models/package.model')
const {phoneKey}=require('./crm')
const {landingKey}=require('./marketing')
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):''
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/
function contactDraft(body={}){
  return {name:clean(body.name,100),phone:clean(body.phone,24),email:clean(body.email,254),message:clean(body.message,5000),
    projectType:clean(body.projectType,80),package:clean(body.package,120),landingKey:landingKey(body.landingKey)||''}
}
function validateContact(body={}){
  const draft=contactDraft(body),phone=phoneKey(draft.phone)
  if(typeof body.name!=='string'||!draft.name||body.name.trim().length>100)return null
  if(typeof body.phone!=='string'||body.phone.trim().length>24||!/^\+?\d{7,15}$/.test(phone))return null
  if(body.email!=null&&(typeof body.email!=='string'||body.email.trim().length>254||(draft.email&&!emailPattern.test(draft.email))))return null
  if(typeof body.message!=='string'||!draft.message||body.message.trim().length>5000)return null
  return {...draft,phone,email:draft.email.toLowerCase()}
}
function selectedService(services=[],key){
  if(typeof key!=='string'||key.length>150)return null
  return services.find(s=>key==='service:'+s._id||key===s.legacyKey||key===s.slug)||null
}
async function selectedPackage(slug,legacyName){
  if(typeof slug==='string'&&slug.trim()&&slug.length<=120)
    return Package.findOne({isActive:true,$or:[{slug:slug.trim()},{aliases:slug.trim()}]}).select('name slug').lean()
  if(typeof legacyName==='string'&&legacyName.trim()&&legacyName.length<=160)
    return Package.findOne({isActive:true,name:legacyName.trim()}).select('name slug').lean()
  return null
}
module.exports={contactDraft,validateContact,selectedService,selectedPackage}
