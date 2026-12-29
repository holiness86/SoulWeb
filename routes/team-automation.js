const router=require('express').Router()
const {randomUUID,timingSafeEqual}=require('node:crypto')
const {requireAdminAuth}=require('../middlewares/auth')
const automation=require('../controllers/team-automation')
const {performance}=require('../controllers/team-performance')
const path='/sw-admin/automations'
function owner(req,res,next){if(!res.locals.manageAccounts)return res.sendStatus(403);next()}
function token(req,res,next){
 const expected=req.session.automationToken,actual=req.body?.token
 if(typeof expected!=='string'||typeof actual!=='string'||Buffer.byteLength(expected)!==Buffer.byteLength(actual)||!timingSafeEqual(Buffer.from(expected),Buffer.from(actual)))return res.sendStatus(403)
 next()
}
router.use(path,requireAdminAuth,owner)
router.get(path,async(req,res)=>{
 const [config,preview,logs,report]=await Promise.all([
  automation.settings(),automation.preview(),
  automation.Run.find().sort({day:-1,startedAt:-1}).limit(35).lean(),
  performance(req.query.range).catch(error=>{console.warn('Team analytics unavailable',error.name);return null})
 ])
 req.session.automationToken ||= randomUUID()
 res.render('admin/Automations',{path,config,preview,logs,report,rules:automation.rules,token:req.session.automationToken,notice:req.flash('automation')})
})
router.post(path+'/settings',token,async(req,res)=>{
 const config=automation.parseSettings(req.body)
 if(!config)return res.status(400).send('زمان اجرا، روزهای کاری و قوانین انتخاب شده را بررسی کنید.')
 await automation.Config.updateOne({_id:automation.configId},{$set:{...config,updatedBy:req.session.user.id}},{upsert:true,runValidators:true})
 req.flash('automation','تنظیمات اتوماسیون ذخیره شد؛ قوانین فعال در نوبت بعدی بررسی می شوند.')
 res.redirect(303,path)
})
router.post(path+'/run',token,async(req,res)=>{
 const runs=await automation.runDue({force:true})
 req.flash('automation',runs.length?'بررسی قوانین فعال انجام شد. نتیجه هر قانون را در تاریخچه اجرا ببینید.':'قانون فعالی برای اجرای مجدد امروز وجود ندارد یا در حال اجراست.')
 res.redirect(303,path+'#automation-history')
})
const cell=value=>{
 let s=value==null?'':String(value)
 if(/^[\t\r ]*[=+@-]/.test(s))s="'"+s
 return '"'+s.replace(/"/g,'""')+'"'
}
router.get(path+'/performance.csv',async(req,res)=>{
 const report=await performance(req.query.range)
 const rows=[['عضو','وظایف ثبت شده در بازه','وظایف تکمیل شده در بازه','تکمیل دارای موعد','تکمیل به موقع','درصد به موقع','وظایف باز فعلی','وظایف معوق فعلی','گزارش های ثبت شده','گزارش های دارای مانع'],
  ...report.members.map(r=>[r.name,r.created,r.done,r.measured,r.onTime,r.rate,r.open,r.late,r.reports,r.blockers])]
 res.set('Content-Type','text/csv; charset=utf-8');res.set('Content-Disposition','attachment; filename=team-performance-'+report.range.days+'-days.csv')
 res.send('\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n'))
})
module.exports=router
