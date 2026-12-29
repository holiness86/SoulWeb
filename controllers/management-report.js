const {Types}=require('mongoose')
const {period}=require('./finance')
const {dateKey}=require('./crm')
const Invoice=require('../models/invoice.model'),Expense=require('../models/expense.model')
const Project=require('../models/project.model'),Client=require('../models/client.model')
const Prospect=require('../models/prospect.model'),Task=require('../models/task.model')
const Review=require('../models/review.model'),DailyReport=require('../models/dailyReport.model')
const monthNames=['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند']
function shift(key,delta){
  const [y,m]=key.split('/').map(Number),index=y*12+m-1+delta
  return String(Math.floor(index/12))+'/'+String(index%12+1).padStart(2,'0')
}
function reportRange(input,now=new Date()){
  const allowed=['month','3m','6m','12m','year','lastyear'],range=allowed.includes(input)?input:'6m'
  const key=period(undefined,now).key,[year,month]=key.split('/').map(Number)
  const n=range==='year'?month:range==='lastyear'||range==='12m'?12:range==='3m'?3:range==='month'?1:6
  const first=range==='lastyear'?String(year-1)+'/01':range==='year'?String(year)+'/01':shift(key,1-n)
  const months=Array.from({length:n},(_,i)=>{
    const k=shift(first,i),r=period(k,now)
    return {key:k,label:monthNames[Number(k.split('/')[1])-1],start:r.start}
  })
  const start=months[0].start,fullEnd=period(shift(first,n),now).start,end=new Date(Math.min(+fullEnd,+now+1))
  const prevStart=period(shift(first,range==='year'?-12:-n),now).start
  // Compare an equal elapsed portion of the preceding period, capped at its end.
  const prevEnd=new Date(Math.min(+start,+prevStart+(end-start)))
  const labels={month:'ماه جاری','3m':'۳ ماه اخیر','6m':'۶ ماه اخیر','12m':'۱۲ ماه اخیر',year:'امسال',lastyear:'سال گذشته'}
  return {range,label:labels[range],months,start,end,prevStart,prevEnd,boundaries:[...months.map(m=>m.start),fullEnd],partial:end<fullEnd}
}
const between=(field,a,b)=>({[field]:{$gte:a,$lt:b}})
const total=(rows,field='count')=>(rows||[]).reduce((n,r)=>n+(Number(r[field])||0),0)
const trend=(current,previous)=>previous>0?Math.round((current-previous)*100/previous):null
const countOf=rows=>rows?.[0]?.count||0
const empty={}
function seriesFor(range,rows,key='count'){
  const map=new Map((rows||[]).map(r=>[+r._id,Number(r[key])||0]))
  return range.months.map(m=>map.get(+m.start)||0)
}
function monthBucket(range,field,output={count:{$sum:1}},extra={}){
  return [{$match:{...extra,...between(field,range.start,range.end)}},{$bucket:{groupBy:'$'+field,boundaries:range.boundaries,output}}]
}
function previousCount(range,field,extra={}){
  return [{$match:{...extra,...between(field,range.prevStart,range.prevEnd)}},{$count:'count'}]
}
async function facet(Model,pipeline){
  const [result]=await Model.aggregate(pipeline)
  return result||empty
}
function lookupName(from,fields){
  return {$lookup:{from,localField:'_id',foreignField:'_id',as:'person',pipeline:[{$project:fields}]}}
}
async function managementReport(req,res,now=new Date()){
  const range=reportRange(req.query.range,now), {access,manageAccounts}=res.locals
  const visibility={financial:!!(access('invoices')||access('finance')),costs:!!access('finance'),invoices:!!access('invoices'),projects:!!access('projects'),clients:!!access('clients'),reviews:!!access('reviews'),crm:!!access('prospects'),tasks:!!access('tasks'),dailyreports:!!access('dailyreports')}
  const person=manageAccounts?null:new Types.ObjectId(req.session.user.id)
  const cur=field=>between(field,range.start,range.end), prev=field=>between(field,range.prevStart,range.prevEnd)
  const invoiceMatch={status:'paid'}
  const projectDone={status:'done'}
  const [inv,exp,pro,cli,rev,crm,tasks,daily]=await Promise.all([
    visibility.financial?facet(Invoice,[
      {$addFields:{reportPaidAt:{$ifNull:['$paidAt',{$ifNull:['$issueDate','$createdAt']}]},reportIssueAt:{$ifNull:['$issueDate','$createdAt']}}},
      {$facet:{
        months:monthBucket(range,'reportPaidAt',{amount:{$sum:'$total'},count:{$sum:1}},invoiceMatch),
        prior:[{$match:{...invoiceMatch,...prev('reportPaidAt')}},{$group:{_id:null,amount:{$sum:'$total'}}}],
        estimated:[{$match:{...invoiceMatch,...cur('reportPaidAt'),paidAt:null}},{$count:'count'}],
        ...(visibility.invoices?{statuses:[{$match:cur('reportIssueAt')},{$group:{_id:'$status',count:{$sum:1}}}]}:{}),
        ...(visibility.clients&&visibility.invoices?{top:[{$match:{...invoiceMatch,...cur('reportPaidAt'),client:{$ne:null}}},{$group:{_id:'$client',revenue:{$sum:'$total'}}},{$sort:{revenue:-1,_id:1}},{$limit:5},lookupName('clients',{name:1,company:1}),...(visibility.projects?[{$lookup:{from:'projects',localField:'_id',foreignField:'client',as:'projects',pipeline:[{$count:'count'}]}}]:[])]}: {})
      }}
    ]):empty,
    visibility.costs?facet(Expense,[{$match:{voidedAt:null}},{$facet:{months:monthBucket(range,'occurredAt',{amount:{$sum:'$amount'}}),prior:[{$match:prev('occurredAt')},{$group:{_id:null,amount:{$sum:'$amount'}}}]}}]):empty,
    visibility.projects?facet(Project,[
      {$addFields:{reportDoneAt:{$ifNull:['$endDate',{$ifNull:['$completedAt',{$ifNull:['$updatedAt','$createdAt']}]}]}}},
      {$facet:{
        created:monthBucket(range,'createdAt'),
        done:monthBucket(range,'reportDoneAt',{count:{$sum:1}},projectDone),
        priorDone:previousCount(range,'reportDoneAt',projectDone),
        estimated:[{$match:{...projectDone,...cur('reportDoneAt'),endDate:null,completedAt:null}},{$count:'count'}],
        types:[{$match:cur('createdAt')},{$group:{_id:'$category',count:{$sum:1}}},{$sort:{count:-1,_id:1}},{$limit:6},lookupName('categories',{title:1})]
      }}
    ]):empty,
    visibility.clients?facet(Client,[{$facet:{months:monthBucket(range,'createdAt'),prior:previousCount(range,'createdAt'),active:[{$match:{isActive:true}},{$count:'count'}]}}]):empty,
    visibility.reviews?facet(Review,[{$match:{isApproved:true,rating:{$gt:0},...cur('createdAt')}},{$group:{_id:null,avg:{$avg:'$rating'},count:{$sum:1}}}]):empty,
    visibility.crm?facet(Prospect,[{$facet:{
      received:monthBucket(range,'createdAt'),
      converted:monthBucket(range,'convertedAt',{count:{$sum:1}},{client:{$ne:null}}),
      cohort:[{$match:{...cur('createdAt'),client:{$ne:null},...cur('convertedAt')}},{$count:'count'}],
      stages:[{$match:cur('createdAt')},{$group:{_id:'$stage',count:{$sum:1}}},{$sort:{count:-1}}]
    }}]):empty,
    visibility.tasks?facet(Task,[...(person?[{$match:{assignedTo:person}}]:[]),{$facet:{
      created:monthBucket(range,'createdAt'),
      completed:monthBucket(range,'doneAt',{count:{$sum:1}},{isDone:true}),
      byMember:[{$match:{isDone:true,...cur('doneAt')}},{$group:{_id:'$assignedTo',count:{$sum:1}}},{$sort:{count:-1,_id:1}},{$limit:20},lookupName('users',{name:1})]
    }}]):empty,
    visibility.dailyreports?facet(DailyReport,[{$match:{day:{$gte:dateKey(range.start),$lte:dateKey(new Date(+range.end-1))},...(person?{member:person}:{})}},{$group:{_id:null,submitted:{$sum:1},blocked:{$sum:{$cond:[{$ne:[{$ifNull:['$blockers','']},'']},1,0]}}}}]):empty
  ])
  const revenue=total(inv.months,'amount'),cost=total(exp.months,'amount'),done=total(pro.done),newClients=total(cli.months)
  const leads=total(crm.received),cohort=countOf(crm.cohort)
  const series={revenue:seriesFor(range,inv.months,'amount'),cost:seriesFor(range,exp.months,'amount'),projects:seriesFor(range,pro.created),done:seriesFor(range,pro.done),clients:seriesFor(range,cli.months),leads:seriesFor(range,crm.received),converted:seriesFor(range,crm.converted),tasks:seriesFor(range,tasks.completed)}
  series.net=series.revenue.map((value,i)=>value-series.cost[i])
  return {
    range:range.range,rangeLabel:range.label,months:range.months.map(m=>m.label),monthKeys:range.months.map(m=>m.key),series,visibility,
    reportDates:{start:range.start,end:new Date(+range.end-1),prevStart:range.prevStart,prevEnd:new Date(+range.prevEnd-1),partial:range.partial},
    kpi:{revenue:{value:revenue,trend:trend(revenue,total(inv.prior,'amount'))},done:{value:done,trend:trend(done,countOf(pro.priorDone))},newClients:{value:newClients,trend:trend(newClients,countOf(cli.prior)),active:countOf(cli.active)},rating:{avg:rev.avg?Math.round(rev.avg*10)/10:null,count:rev.count||0}},
    finance:{cost,net:revenue-cost,estimated:countOf(inv.estimated),trend:trend(cost,total(exp.prior,'amount'))},
    projectEstimated:countOf(pro.estimated),
    crm:{leads,converted:total(crm.converted),cohort,rate:leads?Math.round(cohort*100/leads):null,stages:(crm.stages||[]).map(row=>({label:row._id||'نامشخص',count:row.count}))},
    team:{created:total(tasks.created),completed:total(tasks.completed),byMember:(tasks.byMember||[]).map(row=>({name:row.person?.[0]?.name||'عضو سابق',count:row.count})),submitted:daily.submitted||0,blocked:daily.blocked||0,personal:!manageAccounts},
    types:(pro.types||[]).map(row=>({title:row.person?.[0]?.title||'بدون نوع',count:row.count})),
    topClients:(inv.top||[]).map(row=>({id:row._id,name:row.person?.[0]?.company||row.person?.[0]?.name||'مشتری حذف شده',projects:visibility.projects?(row.projects?.[0]?.count||0):null,revenue:row.revenue})),
    invoiceStatus:Object.fromEntries((inv.statuses||[]).map(row=>[row._id,row.count]))
  }
}
module.exports={reportRange,managementReport,seriesFor}
