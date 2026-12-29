const express=require('express')
const mongoose=require('mongoose')
const {requireAdminAuth}=require('../middlewares/auth')
const {throttle}=require('../middlewares/security')
const portal=require('../controllers/client-portal')
const {BASE,Account,Client,Project,Invoice,Ticket,emailKey,passwordOK,passwordInput,hash,randomToken,token,csrf,privateHeaders,accountForEmail,loginSession,requirePortal,scope,fields,list,dashboard,safeFields,bcrypt}=portal
const router=express.Router()
const push=require('../push')
const ticketAccess=require('../controllers/ticket-access')
const Activity=require('../models/activity.model')
const loginRate=throttle({limit:12,windowMs:15*60*1000})
const writeRate=throttle({limit:25,windowMs:10*60*1000})
const authPageRate=throttle({limit:60,windowMs:10*60*1000})
// Bound CPU-heavy bcrypt operations independently of IP rate limiting.
let authWork=0
function boundedAuth(handler){
 return async(req,res,next)=>{
  if(authWork>=3){res.set('Retry-After','5');return res.status(429).send('در حال حاضر ورودهای همزمان زیاد است. چند لحظه بعد دوباره تلاش کنید.')}
  authWork++
  try{return await handler(req,res,next)}finally{authWork--}
 }
}
const validId=mongoose.isObjectIdOrHexString
// A valid dummy bcrypt hash keeps missing-account checks on the same code path.
const dummyHash='$2b$12$UMo1FeIRldZG2kXtGYc.OOHXa9N3fxC9YFqbn9Gk4UR6lvQbce2fW'
const authView=(req,res,mode,error='',status=200)=>res.status(status).render('portal/auth',{mode,error,csrfToken:token(req),adminSession:Boolean(req.session.user)})
const render=(res,view,data={})=>res.render('portal/index',{view,...data})
router.use(BASE,privateHeaders)
router.get(BASE+'/login',authPageRate,(req,res)=>req.session.clientPortal?res.redirect(BASE):authView(req,res,'login'))
router.get(BASE+'/activate',authPageRate,(req,res)=>authView(req,res,'activate'))
router.post(BASE+'/login',loginRate,csrf(),boundedAuth(async(req,res)=>{
 if(req.session.user)return authView(req,res,'login','برای ورود به حساب مشتری از مرورگر دیگری استفاده کنید.',409)
 const email=emailKey(req.body.email),password=req.body.password
 if(!email||!passwordInput(password))return authView(req,res,'login','ایمیل و رمز عبور را بررسی کنید.',400)
 const {client,account}=await accountForEmail(email,true)
 const matched=await bcrypt.compare(password,account?.passwordHash||dummyHash)
 if(!client||!account?.passwordHash||!matched)return authView(req,res,'login','ایمیل یا رمز عبور درست نیست، یا حساب هنوز فعال نشده است.',401)
 const login=await Account.updateOne({_id:account._id,enabled:true,version:account.version,email,passwordHash:account.passwordHash},{$set:{lastLoginAt:new Date()}})
 if(!login.matchedCount)return authView(req,res,'login','دوباره وارد شوید.',401)
 await loginSession(req,client,account)
 res.redirect(303,BASE)
}))
router.post(BASE+'/activate',loginRate,csrf(),boundedAuth(async(req,res)=>{
 if(req.session.user)return authView(req,res,'activate','برای فعال سازی حساب مشتری از مرورگر دیگری استفاده کنید.',409)
 const email=emailKey(req.body.email),code=typeof req.body.code==='string'?req.body.code.trim():'',password=req.body.password
 if(!email||!/^[-_a-zA-Z0-9]{32}$/.test(code)||!passwordOK(password)||password!==req.body.confirmPassword)return authView(req,res,'activate','ایمیل، کد فعال سازی و رمز عبور حداقل ۱۲ نویسه ای را بررسی کنید.',400)
 const {client,account}=await accountForEmail(email,true)
 if(!client||!account||account.activationHash!==hash(code)||!account.activationExpiresAt||new Date(account.activationExpiresAt)<=new Date())return authView(req,res,'activate','کد فعال سازی معتبر نیست یا منقضی شده است.',400)
 const passwordHash=await bcrypt.hash(password,12),now=new Date()
 const updated=await Account.findOneAndUpdate({_id:account._id,version:account.version,enabled:true,email,activationHash:hash(code),activationExpiresAt:{$gt:now}},{$set:{passwordHash,activatedAt:now,lastLoginAt:now},$unset:{activationHash:1,activationExpiresAt:1},$inc:{version:1}},{returnDocument:'after'}).lean()
 if(!updated)return authView(req,res,'activate','کد فعال سازی معتبر نیست یا قبلا استفاده شده است.',400)
 await loginSession(req,client,updated)
 res.redirect(303,BASE)
}))
router.post(BASE+'/logout',csrf(),async(req,res)=>{
 delete req.session.clientPortal;delete req.session.portalCsrf
 await new Promise((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()))
 res.redirect(303,BASE+'/login')
})
router.get(BASE,requirePortal,async(req,res)=>render(res,'dashboard',{...await dashboard(req.portalClient._id)}))
for(const kind of ['projects','invoices','tickets','subscriptions']){
 router.get(BASE+'/'+kind,requirePortal,async(req,res)=>render(res,kind,{section:await list(req.portalClient._id,kind,req.query.page),notice:req.flash('portal')}))
}
router.get(BASE+'/projects/:id',requirePortal,async(req,res)=>{
 if(!validId(req.params.id))return res.sendStatus(404)
 const client=req.portalClient._id
 const project=await Project.findOne({_id:req.params.id,...scope(client,'projects')}).select(fields.projects).lean()
 if(!project)return res.sendStatus(404)
 const [invoices,tickets]=await Promise.all([list(client,'invoices',1,12,{project:project._id}),list(client,'tickets',1,12,{project:project._id})])
 render(res,'project',{project,invoices,tickets})
})
router.get(BASE+'/invoices/:id',requirePortal,async(req,res)=>{
 if(!validId(req.params.id))return res.sendStatus(404)
 const invoice=await Invoice.findOne({_id:req.params.id,...scope(req.portalClient._id,'invoices')}).select(fields.invoices+' items.description items.quantity items.unitPrice items.total').lean()
 if(!invoice)return res.sendStatus(404)
 const project=invoice.project?await Project.findOne({_id:invoice.project,...scope(req.portalClient._id,'projects')}).select('title').lean():null
 render(res,'invoice',{invoice,project})
})
async function ticketProjects(client,selected){
 const rows=await Project.find(scope(client,'projects')).select('title').sort({updatedAt:-1,_id:-1}).limit(100).lean()
 if(selected&&!rows.some(row=>String(row._id)===String(selected._id)))rows.unshift(selected)
 return rows
}
router.get(BASE+'/tickets/new',requirePortal,async(req,res)=>{
 const id=req.query.project
 let selected
 if(id!==undefined){if(!validId(id))return res.sendStatus(404);selected=await Project.findOne({_id:id,...scope(req.portalClient._id,'projects')}).select('title').lean();if(!selected)return res.sendStatus(404)}
 render(res,'newTicket',{draft:{project:selected?String(selected._id):''},projectChoices:await ticketProjects(req.portalClient._id,selected)})
})
router.post(BASE+'/tickets',requirePortal,writeRate,csrf(),async(req,res)=>{
 const subject=safeFields(req.body.subject,160),body=safeFields(req.body.body,5000),department=req.body.department,projectId=req.body.project
 const client=req.portalClient
 let project
 if(projectId!==undefined&&projectId!==''){if(!validId(projectId))return res.sendStatus(400);project=await Project.findOne({_id:projectId,...scope(client._id,'projects')}).select('title').lean();if(!project)return res.sendStatus(404)}
 if(!subject||subject.length>160||!body||body.length>5000||!['technical','financial','sales','general'].includes(department))return res.status(422).render('portal/index',{view:'newTicket',draft:{subject,body,department,project:project?String(project._id):''},projectChoices:await ticketProjects(client._id,project),error:'موضوع، بخش و متن درخواست را بررسی کنید.'})
 const assignedTo=await ticketAccess.responsible(department)
 let ticket
 for(let tries=0;tries<3;tries++){
  try{ticket=await Ticket.create({client:client._id,...(project?{project:project._id}:{}),requesterName:client.name,requesterEmail:client.email,requesterPhone:client.phone||'',assignedTo,subject,department,priority:'medium',status:'open',source:'client_portal',portalVisible:true,portalClient:client._id,messages:[{sender:'client',body}]});break}catch(err){if(err.code!==11000||tries===2)throw err}
 }
 await Promise.allSettled([push.ticket(ticket),Activity.create({type:'ticket_created',title:'تیکت جدید از پرتال مشتری',icon:'bi-ticket-detailed-fill',colorVariant:'warning'})])
 res.redirect(303,BASE+'/tickets/'+ticket._id)
})
router.get(BASE+'/tickets/:id',requirePortal,async(req,res)=>{
 if(!validId(req.params.id))return res.sendStatus(404)
 const ticket=await Ticket.findOne({_id:req.params.id,...scope(req.portalClient._id,'tickets')}).select(fields.tickets+' messages.sender messages.body messages.createdAt').lean()
 if(!ticket)return res.sendStatus(404)
 const project=ticket.project?await Project.findOne({_id:ticket.project,...scope(req.portalClient._id,'projects')}).select('title').lean():null
 render(res,'ticket',{ticket,project,notice:req.flash('portal')})
})
router.post(BASE+'/tickets/:id/reply',requirePortal,writeRate,csrf(),async(req,res)=>{
 if(!validId(req.params.id))return res.sendStatus(404)
 const body=safeFields(req.body.body,5000)
 if(!body||body.length>5000)return res.status(422).send('متن پیام را بررسی کنید.')
 const now=new Date()
 const ticket=await Ticket.findOneAndUpdate({_id:req.params.id,...scope(req.portalClient._id,'tickets'),status:{$in:['open','pending']}},{$push:{messages:{sender:'client',body,createdAt:now,updatedAt:now}},$set:{status:'open'},$unset:{closedAt:1},$inc:{__v:1}},{returnDocument:'after',runValidators:true}).select('subject assignedTo messages status').lean()
 if(!ticket)return res.sendStatus(404)
 await push.ticket(ticket,'پاسخ جدید مشتری','client-reply:'+ticket.messages.length).catch(()=>{})
 res.redirect(303,BASE+'/tickets/'+ticket._id)
})
router.get(BASE+'/account',requirePortal,(req,res)=>render(res,'account',{notice:req.flash('portal')}))
router.post(BASE+'/account/password',requirePortal,loginRate,csrf(),boundedAuth(async(req,res)=>{
 const {currentPassword,password,confirmPassword}=req.body
 if(!passwordInput(currentPassword)||!passwordOK(password)||password!==confirmPassword)return res.status(422).render('portal/index',{view:'account',error:'رمز جدید باید حداقل ۱۲ نویسه باشد و با تکرار آن مطابقت داشته باشد.'})
 const account=await Account.findOne({_id:req.portalAccount._id,client:req.portalClient._id,version:req.portalAccount.version,enabled:true}).select('+passwordHash').lean()
 if(!account?.passwordHash||!await bcrypt.compare(currentPassword,account.passwordHash))return res.status(401).render('portal/index',{view:'account',error:'رمز عبور فعلی درست نیست.'})
 const passwordHash=await bcrypt.hash(password,12)
 const updated=await Account.findOneAndUpdate({_id:account._id,version:account.version,enabled:true,passwordHash:account.passwordHash},{$set:{passwordHash},$inc:{version:1}},{returnDocument:'after'}).lean()
 if(!updated)return res.status(409).send('حساب تغییر کرده است. دوباره وارد شوید.')
 await loginSession(req,req.portalClient,updated)
 req.flash('portal','رمز عبور تغییر کرد.')
 res.redirect(303,BASE+'/account')
}))
// Owner-only management is intentionally separate from ordinary CRM edits and undo receipts.
const adminBase='/sw-admin/clients/:id/portal'
async function ownerClient(req,res,next){
 if(!res.locals.manageAccounts)return res.sendStatus(403)
 if(!validId(req.params.id))return res.sendStatus(404)
 req.managedClient=await Client.findById(req.params.id).select('name email isActive company').lean()
 if(!req.managedClient)return res.sendStatus(404)
 next()
}
const adminLink=req=>'/sw-admin/clients/'+req.managedClient._id+'/portal'
async function adminView(req,res,extra={}){
 const client=req.managedClient
 const limit=20
 const requested=value=>typeof value==='string'&&/^\d{1,8}$/.test(value)?Math.max(1,Number(value)):1
 const [account,ticketCount,projectCount]=await Promise.all([
  Account.findOne({client:client._id}).select('email enabled activatedAt activationExpiresAt lastLoginAt').lean(),
  Ticket.countDocuments({client:client._id}),Project.countDocuments({client:client._id})
 ])
 const ticketPages=Math.max(1,Math.ceil(ticketCount/limit)),projectPages=Math.max(1,Math.ceil(projectCount/limit))
 const ticketPage=Math.min(requested(req.query.ticketsPage),ticketPages),projectPage=Math.min(requested(req.query.projectsPage),projectPages)
 const [tickets,projects]=await Promise.all([
  Ticket.find({client:client._id}).select('ticketNo subject portalVisible portalClient status').sort({updatedAt:-1,_id:-1}).skip((ticketPage-1)*limit).limit(limit).lean(),
  Project.find({client:client._id}).select('title clientUpdate clientUpdateAt clientUpdateFor').sort({updatedAt:-1,_id:-1}).skip((projectPage-1)*limit).limit(limit).lean()
 ])
 res.render('admin/ClientPortal',{client,account,tickets,projects,ticketPage,ticketPages,projectPage,projectPages,csrfToken:token(req,'portalAdminCsrf'),...extra})
}
router.get(adminBase,requireAdminAuth,ownerClient,(req,res)=>adminView(req,res))
router.post(adminBase+'/invite',requireAdminAuth,ownerClient,csrf('portalAdminCsrf'),async(req,res)=>{
 const client=req.managedClient,email=emailKey(client.email)
 if(!client.isActive||!email)return res.status(422).send('مشتری باید فعال و دارای ایمیل معتبر باشد.')
 const code=randomToken(),expires=new Date(Date.now()+48*60*60*1000)
 await Account.findOneAndUpdate({_id:client._id,client:client._id},{$set:{email,enabled:true,activationHash:hash(code),activationExpiresAt:expires},$unset:{passwordHash:1,activatedAt:1,lastLoginAt:1},$inc:{version:1}},{upsert:true,runValidators:true,returnDocument:'after',setDefaultsOnInsert:false})
 return adminView(req,res,{activationCode:code,expires})
})
router.post(adminBase+'/disable',requireAdminAuth,ownerClient,csrf('portalAdminCsrf'),async(req,res)=>{
 await Account.updateOne({client:req.managedClient._id},{$set:{enabled:false},$unset:{passwordHash:1,activationHash:1,activationExpiresAt:1,activatedAt:1},$inc:{version:1}})
 res.redirect(303,adminLink(req))
})
router.post(adminBase+'/tickets/:ticketId',requireAdminAuth,ownerClient,csrf('portalAdminCsrf'),async(req,res)=>{
 if(!validId(req.params.ticketId)||!['show','hide'].includes(req.body.visibility))return res.sendStatus(400)
 const result=await Ticket.updateOne({_id:req.params.ticketId,client:req.managedClient._id},{...(req.body.visibility==='show'?{$set:{portalVisible:true,portalClient:req.managedClient._id}}:{$set:{portalVisible:false},$unset:{portalClient:1}}),$inc:{__v:1}},{runValidators:true})
 if(!result.matchedCount)return res.sendStatus(404)
 res.redirect(303,adminLink(req)+'#tickets')
})
router.post(adminBase+'/projects/:projectId',requireAdminAuth,ownerClient,csrf('portalAdminCsrf'),async(req,res)=>{
 if(!validId(req.params.projectId)||typeof req.body.clientUpdate!=='string'||req.body.clientUpdate.trim().length>2000)return res.sendStatus(400)
 const result=await Project.updateOne({_id:req.params.projectId,client:req.managedClient._id},{$set:{clientUpdate:req.body.clientUpdate.trim(),clientUpdateAt:new Date(),clientUpdateFor:req.managedClient._id},$inc:{__v:1}},{runValidators:true})
 if(!result.matchedCount)return res.sendStatus(404)
 res.redirect(303,adminLink(req)+'#projects')
})
module.exports=router
