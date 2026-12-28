const router=require('express').Router()
const {randomUUID}=require('node:crypto')
const {requireAdminAuth,permissionFor}=require('../middlewares/auth')
const {dateKey,validDateKey}=require('../controllers/crm')
const User=require('../models/user.model')
const Report=require('../models/dailyReport.model')
const path='/sw-admin/dailyreports'
const clean=v=>typeof v==='string'?v.trim():''
router.get(path,requireAdminAuth,async(req,res)=>{
 const today=dateKey()
 const day=res.locals.manageAccounts&&validDateKey(req.query.day)&&req.query.day<=today?req.query.day:today
 const mine=await Report.findOne({member:req.session.user.id,day:today}).lean()
 let members=[], reports=[]
 if(res.locals.manageAccounts){
  members=(await User.find({isActive:true}).select('name role permissions').sort({name:1}).lean()).filter(user=>permissionFor(user,'dailyreports')==='edit')
  reports=await Report.find({day}).populate('member','name').lean()
 }
 req.session.dailyReportToken ||= randomUUID()
 res.render('admin/DailyReports',{path,token:req.session.dailyReportToken,today,day,mine,members,reports})
})
router.post(path,requireAdminAuth,async(req,res)=>{
 const body=req.body||{}, now=new Date(), day=dateKey(now)
 if(!body.token||body.token!==req.session.dailyReportToken)return res.sendStatus(403)
 if(body.day!==day)return res.status(409).send('روز کاری تغییر کرده است. صفحه را دوباره باز کنید.')
 const completed=clean(body.completed), next=clean(body.next), blockers=clean(body.blockers)
 if(!completed||[completed,next,blockers].some(v=>v.length>3000))return res.status(400).send('گزارش انجام کارها و طول متن را بررسی کنید')
 const filter={member:req.session.user.id,day}
 try {await Report.updateOne(filter,{$set:{completed,next,blockers},$setOnInsert:{submittedAt:now}},{upsert:true,runValidators:true})}
 catch(error){if(error.code!==11000)throw error;await Report.updateOne(filter,{$set:{completed,next,blockers}},{runValidators:true})}
 res.redirect(303,path)
})
module.exports=router
