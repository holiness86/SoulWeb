const {randomBytes,createHash,timingSafeEqual}=require('node:crypto')
const mongoose=require('mongoose')
const bcrypt=require('bcryptjs')
const Client=require('../models/client.model')
const Account=require('../models/clientPortalAccount.model')
const Project=require('../models/project.model')
const Invoice=require('../models/invoice.model')
const Ticket=require('../models/Ticket.model')
const Subscription=require('../models/subscription.model')
const BASE='/clients/portal'
const sessionLifetime=12*60*60*1000
const emailKey=value=>typeof value==='string'&&value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())?value.trim().toLowerCase():''
const passwordOK=value=>typeof value==='string'&&value.length>=12&&Buffer.byteLength(value)<=72
const passwordInput=value=>typeof value==='string'&&value.length>0&&Buffer.byteLength(value)<=72
const hash=value=>createHash('sha256').update(value).digest('hex')
const randomToken=()=>randomBytes(24).toString('base64url')
function token(req,key='portalCsrf'){
 if(!req.session[key])req.session[key]=randomToken()
 return req.session[key]
}
function csrf(key='portalCsrf'){
 return (req,res,next)=>{
  const expected=req.session?.[key],actual=req.body?._csrf
  if(typeof expected!=='string'||typeof actual!=='string'||Buffer.byteLength(actual)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(actual),Buffer.from(expected)))return res.status(403).send('اعتبار فرم پایان یافته است. صفحه را دوباره باز کنید.')
  next()
 }
}
function privateHeaders(req,res,next){
 res.set({'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'})
 next()
}
async function accountForEmail(email,withSecrets=false){
 const client=await Client.findOne({email,isActive:true}).select('name email company phone address updatedAt').lean()
 if(!client)return {}
 const query=Account.findOne({client:client._id,email,enabled:true})
 if(withSecrets)query.select('+passwordHash +activationHash')
 const account=await query.lean()
 return {client,account}
}
function stamp(client){return client.updatedAt?new Date(client.updatedAt).toISOString():''}
async function loginSession(req,client,account){
 await new Promise((resolve,reject)=>req.session.regenerate(e=>e?reject(e):resolve()))
 req.session.clientPortal={id:String(client._id),account:String(account._id),version:account.version,clientStamp:stamp(client),issuedAt:Date.now()}
 token(req)
 await new Promise((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()))
}
async function requirePortal(req,res,next){
 const s=req.session?.clientPortal
 if(!s||!mongoose.isObjectIdOrHexString(s.id)||!mongoose.isObjectIdOrHexString(s.account)||!Number.isSafeInteger(s.version)||!Number.isFinite(s.issuedAt)||Date.now()-s.issuedAt>=sessionLifetime){
  if(req.session)delete req.session.clientPortal
  return res.redirect(303,BASE+'/login')
 }
 const [client,account]=await Promise.all([
  Client.findOne({_id:s.id,isActive:true}).select('name email company phone address updatedAt').lean(),
  Account.findOne({_id:s.account,client:s.id,version:s.version,enabled:true,passwordHash:{$type:'string'}}).select('email version activatedAt').lean()
 ])
 if(!client||!account||account.email!==emailKey(client.email)||s.clientStamp!==stamp(client)){
  delete req.session.clientPortal
  return res.redirect(303,BASE+'/login')
 }
 req.portalClient=client;req.portalAccount=account
 res.locals.portalClient=client;res.locals.csrfToken=token(req)
 next()
}
const invoiceStates=['sent','overdue','paid']
const scope=(client,kind)=>kind==='invoices'?{client,status:{$in:invoiceStates}}:kind==='tickets'?{client,portalVisible:true,portalClient:client}:kind==='subscriptions'?{client,active:true}:{client}
const models={projects:Project,invoices:Invoice,tickets:Ticket,subscriptions:Subscription}
const fields={
 projects:'title status progress startDate deadline endDate clientUpdate clientUpdateAt clientUpdateFor',
 invoices:'invoiceNumber status subtotal discount tax total issueDate dueDate paidAt project',
 tickets:'ticketNo subject status department createdAt updatedAt project',
 subscriptions:'title amount period nextRenewal active'
}
async function list(client,kind,requestedPage=1,limit=12,extra={}){
 const filter={...extra,...scope(client,kind)}
 const n=typeof requestedPage==='string'&&/^\d{1,8}$/.test(requestedPage)?Math.max(1,Number(requestedPage)):1
 const model=models[kind],total=await model.countDocuments(filter),pages=Math.max(1,Math.ceil(total/limit)),page=Math.min(n,pages)
 const rows=await model.find(filter).select(fields[kind]).sort({updatedAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).lean()
 return {rows,total,page,pages}
}
async function dashboard(client){
 const [projects,invoices,tickets,subscriptions,financial]=await Promise.all([
  list(client,'projects',1,4),list(client,'invoices',1,4),list(client,'tickets',1,4),list(client,'subscriptions',1,4),
  Invoice.aggregate([{$match:scope(new mongoose.Types.ObjectId(String(client)),'invoices')},{$group:{_id:'$status',sum:{$sum:'$total'}}}])
 ])
 const sums=Object.fromEntries(financial.map(row=>[row._id,Number(row.sum)||0]))
 return {projects,invoices,tickets,subscriptions,paid:sums.paid||0,due:(sums.sent||0)+(sums.overdue||0)}
}
function safeFields(value,max){
 return typeof value==='string'?value.trim().slice(0,max+1):''
}
module.exports={BASE,Account,Client,Project,Invoice,Ticket,Subscription,emailKey,passwordOK,passwordInput,hash,randomToken,token,csrf,privateHeaders,accountForEmail,loginSession,requirePortal,scope,fields,list,dashboard,safeFields,bcrypt}
