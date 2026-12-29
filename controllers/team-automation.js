const {randomUUID}=require('node:crypto')
const {dateKey}=require('./crm')
const {permissionFor}=require('../middlewares/auth')
const Config=require('../models/teamAutomation.model')
const Run=require('../models/automationRun.model')
const User=require('../models/user.model')
const Task=require('../models/task.model')
const Ticket=require('../models/Ticket.model')
const Project=require('../models/project.model')
const Prospect=require('../models/prospect.model')
const Invoice=require('../models/invoice.model')
const Report=require('../models/dailyReport.model')
const Subscription=require('../models/subscription.model')
const {createRenewalDraft}=require('./renewal-draft')
const push=require('../push')
const configId='operations'
const weekdays=[6,0,1,2,3,4]
const rules=Object.freeze({
 tasks:{title:'وظایف عقب افتاده',description:'جمع بندی وظایف باز با موعد گذشته برای مسئول هر وظیفه و مدیران.',icon:'list-check',page:'tasks',kind:'operationsTasks',assignment:'assignedTo'},
 tickets:{title:'تیکت های نیازمند رسیدگی',description:'تیکت فوری باز یا تیکت باز بدون به روزرسانی در ۲۴ ساعت اخیر؛ مسئول تیکت و مدیران.',icon:'chat-dots',page:'tickets',kind:'operationsTickets',assignment:'assignedTo'},
 projects:{title:'موعد تحویل پروژه',description:'موعد گذشته یا تا سه روز آینده؛ مدیران و ثبت کننده پروژه با دسترسی مجاز.',icon:'kanban',page:'projects',kind:'operationsProjects',assignment:'createdBy'},
 crm:{title:'پیگیری مذاکرات فروش',description:'مذاکرات تعیین موعد شده و نیازمند پیگیری امروز یا قبل؛ مدیران و اعضای دارای دسترسی ویرایش CRM.',icon:'person-lines-fill',page:'prospects',kind:'operationsCrm'},
 invoices:{title:'فاکتورهای پرداخت نشده معوق',description:'فاکتورهای معوق یا ارسال شده با سررسید گذشته؛ مدیران و اعضای دارای دسترسی ویرایش فاکتور.',icon:'receipt',page:'invoices',kind:'operationsInvoices'},
 dailyreports:{title:'یادآوری گزارش روزانه',description:'برای اعضای دارای مجوز ثبت گزارش که هنوز فرم امروز را تکمیل نکرده اند.',icon:'journal-check',page:'dailyreports',kind:'operationsReports',evening:true},
 renewals:{title:'پیش نویس تمدید خدمات دوره ای',description:'یک دوره سررسید شده در هر روز برای هر اشتراک فعال؛ فقط پیش نویس، بدون ارسال به مشتری یا دریافت وجه.',icon:'arrow-repeat',page:'invoices',calendar:true}
})
const defaults=()=>({rules:Object.fromEntries(Object.keys(rules).map(key=>[key,false])),morning:'09:00',reportTime:'17:00',weekdays:[...weekdays]})
const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const hhmm=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)
const localWeekday=now=>new Date(dateKey(now)+'T12:00:00Z').getUTCDay()
function normalized(doc){
 const base=defaults(),stored=doc?.rules instanceof Map?Object.fromEntries(doc.rules):doc?.rules||{}
 for(const key of Object.keys(rules))base.rules[key]=stored[key]===true
 if(hhmm(doc?.morning))base.morning=doc.morning
 if(hhmm(doc?.reportTime))base.reportTime=doc.reportTime
 if(Array.isArray(doc?.weekdays)&&doc.weekdays.length&&doc.weekdays.every(x=>Number.isInteger(x)&&x>=0&&x<=6))base.weekdays=[...new Set(doc.weekdays)]
 return base
}
async function settings(){return normalized(await Config.findById(configId).lean())}
function parseSettings(body){
 if(!hhmm(body?.morning)||!hhmm(body.reportTime))return null
 const keys=body.rules===undefined?[]:Array.isArray(body.rules)?body.rules:[body.rules]
 if(keys.some(key=>typeof key!=='string'||!Object.hasOwn(rules,key)))return null
 const days=Array.isArray(body.weekdays)?body.weekdays:[body.weekdays]
 if(!days.length||days.some(d=>typeof d!=='string'||!/^[0-6]$/.test(d)))return null
 return {rules:Object.fromEntries(Object.keys(rules).map(key=>[key,keys.includes(key)])),morning:body.morning,reportTime:body.reportTime,weekdays:[...new Set(days.map(Number))]}
}
function dueRules(config,now=new Date(),force=false){
 const time=timeFormat.format(now),workday=config.weekdays.includes(localWeekday(now))
 return Object.keys(rules).filter(key=>config.rules[key]&&(force||(rules[key].calendar||workday)&&time>=(rules[key].evening?config.reportTime:config.morning)))
}
function queueSpecs(now){
 const today=dateKey(now),start=new Date(today+'T00:00:00+03:30'),limit=new Date(+start+4*86400000)
 return {
  tasks:{model:Task,filter:{isDone:false,dueDate:{$type:'date',$lt:start}}},
  tickets:{model:Ticket,filter:{status:'open',$or:[{priority:'urgent'},{updatedAt:{$type:'date',$lte:new Date(+now-86400000)}}]}},
  projects:{model:Project,filter:{status:{$in:['active','review','hold']},deadline:{$type:'date',$lt:limit}}},
  crm:{model:Prospect,filter:{client:null,stage:{$nin:['توافق شد','عدم همکاری']},nextFollowUp:{$gt:'',$lte:today}}},
  invoices:{model:Invoice,filter:{$or:[{status:'overdue'},{status:'sent',dueDate:{$type:'date',$lt:start}}]}}
 }
}
async function activePeople(){return User.find({isActive:true}).select('_id name role permissions notificationPreferences').lean()}
function eligible(person,spec){
 if(person.role==='admin')return Boolean(permissionFor(person,spec.page))
 return spec.assignment?Boolean(permissionFor(person,spec.page)):permissionFor(person,spec.page)==='edit'
}
async function reportMissing(people,today){
 const permitted=people.filter(person=>permissionFor(person,'dailyreports')==='edit')
 if(!permitted.length)return []
 const submitted=await Report.distinct('member',{day:today,member:{$in:permitted.map(person=>person._id)}})
 const seen=new Set(submitted.map(String))
 return permitted.filter(person=>!seen.has(String(person._id)))
}
async function renewalCandidates(today,limit=20){
 const [result]=await Subscription.aggregate([
  {$match:{active:true,nextRenewal:{$type:'string',$lte:today,$regex:/^\d{4}-\d{2}-\d{2}$/},automationLastDay:{$ne:today}}},
  {$lookup:{from:'clients',localField:'client',foreignField:'_id',as:'eligibleClient',pipeline:[{$match:{isActive:true}},{$project:{_id:1}}]}},
  {$match:{'eligibleClient.0':{$exists:true}}},
  {$facet:{count:[{$count:'value'}],rows:[{$sort:{nextRenewal:1,_id:1}},{$limit:limit},{$project:{nextRenewal:1}}]}}
 ])
 return {count:result?.count?.[0]?.value||0,rows:result?.rows||[]}
}
async function preview(now=new Date()){
 const specs=queueSpecs(now),today=dateKey(now)
 const values=await Promise.all(Object.keys(rules).map(async key=>{
  try{
   if(key==='dailyreports')return [key,(await reportMissing(await activePeople(),today)).length]
   if(key==='renewals')return [key,(await renewalCandidates(today,1)).count]
   return [key,await specs[key].model.countDocuments(specs[key].filter)]
  }catch(err){console.warn('Automation preview unavailable',key,err.name);return [key,null]}
 }))
 return Object.fromEntries(values)
}
function recipientsFor(people,spec,groups){
 const total=groups.reduce((sum,g)=>sum+g.count,0),counts=new Map(groups.map(g=>[String(g._id),g.count]))
 return people.filter(person=>eligible(person,spec)).map(person=>({person,count:!spec.assignment||person.role==='admin'?total:counts.get(String(person._id))||0})).filter(row=>row.count>0)
}
async function executeReminder(key,now){
 const spec=rules[key],today=dateKey(now),people=await activePeople()
 let recipients,examined
 if(key==='dailyreports'){
  const missing=await reportMissing(people,today);examined=missing.length;recipients=missing.map(person=>({person,count:1}))
 }else{
  const q=queueSpecs(now)[key]
  const group=await q.model.aggregate([{$match:q.filter},{$group:{_id:spec.assignment?'$'+spec.assignment:null,count:{$sum:1}}}])
  examined=group.reduce((sum,row)=>sum+row.count,0);recipients=recipientsFor(people,spec,group)
 }
 let created=0,skipped=0,failures=0
 for(const {person,count} of recipients){
  try{
   const body=key==='dailyreports'?'گزارش امروز شما هنوز ثبت نشده است. فرم گزارش روزانه را تکمیل کنید.':count.toLocaleString('fa-IR')+' مورد در زمان بررسی امروز نیازمند رسیدگی بود. وضعیت به روز را در بخش مربوط بررسی کنید.'
   if(await push.digest(spec.kind,person,today,body))created++;else skipped++
  }catch(error){failures++;console.warn('Automation notification failed',key,error.name)}
 }
 return {examined,created,skipped,remaining:failures,status:failures?'partial':'complete'}
}
async function executeRenewals(now){
 const today=dateKey(now),{count,rows}=await renewalCandidates(today)
 let created=0,skipped=0,failed=0
 for(const row of rows){
  try{const result=await createRenewalDraft({id:row._id,renewal:row.nextRenewal,today,automatic:true})
    if(result.state==='ready'){if(result.created)created++;else skipped++}else{skipped++;if(result.state==='conflict')failed++}
  }catch(err){failed++;console.warn('Renewal automation failed',err.name)}
 }
 const remaining=Math.max(0,count-rows.length)+failed
 return {examined:rows.length,created,skipped,remaining,status:remaining?'partial':'complete'}
}
async function claim(key,today,now){
 const id=today+':'+key,lease=randomUUID()
 try{
  return await Run.findOneAndUpdate({_id:id,$or:[{status:{$in:['failed','partial']},retryAt:{$lte:now}},{status:'running',leaseUntil:{$lte:now}}]},
   {$set:{rule:key,day:today,status:'running',lease,leaseUntil:new Date(+now+10*60000),startedAt:now,expires:new Date(+now+45*86400000)},$inc:{attempts:1}},
   {upsert:true,returnDocument:'after',setDefaultsOnInsert:false}).lean()
 }catch(err){if(err.code===11000)return null;throw err}
}
async function runDue({now=new Date(),force=false}={}){
 const config=await settings(),today=dateKey(now),done=[]
 for(const key of dueRules(config,now,force)){
  const run=await claim(key,today,now)
  if(!run)continue
  let result
  try{result=await (key==='renewals'?executeRenewals(now):executeReminder(key,now))}
  catch(error){console.warn('Team automation failed',key,error.name);result={status:'failed',examined:0,created:0,skipped:0,remaining:0,message:'اجرای قانون کامل نشد؛ در نوبت بعد دوباره بررسی می شود.'}}
  const update={status:result.status,remaining:result.remaining,finishedAt:new Date(),retryAt:new Date(Date.now()+15*60000),message:result.message||'',examined:result.examined,skipped:result.skipped}
  await Run.updateOne({_id:run._id,lease:run.lease},{$set:update,$inc:{created:result.created}})
  done.push({key,...result})
 }
 return done
}
function start(){
 let running=false
 async function tick(){
  if(running)return
  running=true
  try{await runDue()}catch(error){console.warn('Team automation tick failed',error.name)}
  finally{running=false}
 }
 tick();setInterval(tick,5*60000).unref()
}
module.exports={Config,Run,configId,rules,defaults,normalized,settings,parseSettings,dueRules,queueSpecs,recipientsFor,reportMissing,renewalCandidates,preview,executeReminder,executeRenewals,claim,runDue,start}
