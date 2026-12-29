const router=require('express').Router()
const mongoose=require('mongoose')
const {randomUUID}=require('node:crypto')
const Subscription=require('../models/subscription.model')
const Client=require('../models/client.model')
const Package=require('../models/package.model')
const Invoice=require('../models/invoice.model')
const {requireAdminAuth}=require('../middlewares/auth')
const {dateKey,validDateKey}=require('../controllers/crm')
const {renewalAnchor,nextRenewal}=require('../controllers/subscriptions')
const path='/sw-admin/finance/subscriptions'
function canInvoice(req,res,next) {
 if(!res.locals.access('clients')||res.locals.access('invoices')!=='edit')return res.sendStatus(403)
 next()
}
router.get(path,requireAdminAuth,async(req,res)=>{
 const [rows,clients,plans]=await Promise.all([
   Subscription.find().populate('client','name company').sort({active:-1,nextRenewal:1}).lean(),
   res.locals.access('clients')?Client.find({isActive:true}).select('name company').sort({name:1}).lean():[],
   Package.find({isActive:true,billingPeriod:{$in:['monthly','yearly']},price:{$gt:0}}).select('name billingPeriod price').lean()
 ])
 req.session.subscriptionToken ||= randomUUID()
 res.render('admin/Subscriptions',{path,rows,clients,plans,today:dateKey(),token:req.session.subscriptionToken})
})
function token(req,res,next){if(!req.body?.token||req.body.token!==req.session.subscriptionToken)return res.sendStatus(403);next()}
router.post(path,requireAdminAuth,canInvoice,token,async(req,res)=>{
 const {client,plan,date}=req.body
 if(!mongoose.isObjectIdOrHexString(client)||!mongoose.isObjectIdOrHexString(plan)||!validDateKey(date))return res.status(400).send('مشتری، بسته و تاریخ را بررسی کنید')
 const [customer,pkg]=await Promise.all([Client.exists({_id:client,isActive:true}),Package.findOne({_id:plan,isActive:true,billingPeriod:{$in:['monthly','yearly']}}).lean()])
 const amount=Math.round(Number(pkg?.price)*1e6)
 if(!customer||!pkg||!Number.isSafeInteger(amount)||amount<1)return res.status(400).send('مشتری یا بسته معتبر نیست')
 await Subscription.create({client,plan,title:pkg.name,amount,period:pkg.billingPeriod,anchorDay:renewalAnchor(date),nextRenewal:date,createdBy:req.session.user.id})
 res.redirect(303,path)
})
router.post(path+'/:id/toggle',requireAdminAuth,canInvoice,token,async(req,res)=>{
 if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
 const sub=await Subscription.findById(req.params.id)
 if(!sub)return res.sendStatus(404)
 sub.active=!sub.active;await sub.save();res.redirect(303,path)
})
router.post(path+'/:id/invoice',requireAdminAuth,canInvoice,token,async(req,res)=>{
 if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
 const sub=await Subscription.findById(req.params.id).lean()
 if(!sub||!sub.active||sub.nextRenewal>dateKey()||req.body.renewal!==sub.nextRenewal||!await Client.exists({_id:sub.client,isActive:true}))return res.status(409).send('اشتراک یا زمان تمدید را بررسی کنید')
 const number='SUB-'+sub._id+'-'+sub.nextRenewal
 let invoice=await Invoice.findOne({invoiceNumber:number})
 if(!invoice) {
   try { invoice=await Invoice.create({invoiceNumber:number,client:sub.client,subscription:sub._id,renewalDate:sub.nextRenewal,status:'draft',dueDate:new Date(sub.nextRenewal+'T12:00:00+03:30'),items:[{description:sub.title,quantity:1,unitPrice:sub.amount}],createdBy:req.session.user.id}); await require('../push').invoice(invoice) }
   catch(error) {if(error.code!==11000)throw error;invoice=await Invoice.findOne({invoiceNumber:number})}
 }
 if(!invoice)return res.sendStatus(409)
 await Subscription.updateOne({_id:sub._id,nextRenewal:sub.nextRenewal},{$set:{nextRenewal:nextRenewal(sub.nextRenewal,sub.period,sub.anchorDay)}})
 res.redirect(303,'/sw-admin/invoices/'+invoice._id+'/edit')
})
module.exports=router
