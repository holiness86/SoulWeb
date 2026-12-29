const {dateKey}=require('./crm')
const Task=require('../models/task.model')
const Report=require('../models/dailyReport.model')
const Ticket=require('../models/Ticket.model')
const User=require('../models/user.model')
const {permissionFor}=require('../middlewares/auth')
const zone='Asia/Tehran'
const dayExpr=field=>({$dateToString:{format:'%Y-%m-%d',date:field,timezone:zone}})
function rangeFor(value,now=new Date()){
 const days=['7','30','90'].includes(value)?Number(value):30
 const today=dateKey(now),end=new Date(today+'T00:00:00+03:30'),start=new Date(+end-(days-1)*86400000)
 return {days,today,start,end:new Date(+now+1),startDay:dateKey(start),todayStart:end}
}
function taskPipeline(range){
 const inRange=field=>({[field]:{$gte:range.start,$lt:range.end}})
 const timed={$eq:[{$type:'$dueDate'},'date']}
 return [{$facet:{
  created:[{$match:inRange('createdAt')},{$group:{_id:'$assignedTo',created:{$sum:1}}}],
  done:[{$match:{isDone:true,...inRange('doneAt')}},{$group:{_id:'$assignedTo',done:{$sum:1},measured:{$sum:{$cond:[timed,1,0]}},onTime:{$sum:{$cond:[timed,{$cond:[{$lte:[dayExpr('$doneAt'),dayExpr('$dueDate')]},1,0]},0]}}}}],
  open:[{$match:{isDone:false}},{$group:{_id:'$assignedTo',open:{$sum:1},late:{$sum:{$cond:[{$and:[timed,{$lt:['$dueDate',range.todayStart]}]},1,0]}}}}]
 }}]
}
function ticketPipeline(range){
 // Only actual customer-started conversations with dated admin replies.
 return [{$match:{createdAt:{$gte:range.start,$lt:range.end}}},
  {$project:{status:1,createdAt:1,first:{$arrayElemAt:[{$ifNull:['$messages',[]]},0]},adminMessages:{$filter:{input:{$ifNull:['$messages',[]]},as:'m',cond:{$and:[{$eq:['$$m.sender','admin']},{$eq:[{$type:'$$m.createdAt'},'date']}]}}}}},
  {$match:{'first.sender':'client'}},
  {$set:{started:{$cond:[{$eq:[{$type:'$first.createdAt'},'date']},'$first.createdAt','$createdAt']}}},
  {$set:{replyAt:{$min:{$map:{input:{$filter:{input:'$adminMessages',as:'m',cond:{$gte:['$$m.createdAt','$started']}}},as:'m',in:'$$m.createdAt'}}}}},
  {$group:{_id:null,requests:{$sum:1},replied:{$sum:{$cond:[{$eq:[{$type:'$replyAt'},'date']},1,0]}},avgMinutes:{$avg:{$cond:[{$eq:[{$type:'$replyAt'},'date']},{$divide:[{$subtract:['$replyAt','$started']},60000]},null]}},closed:{$sum:{$cond:[{$eq:['$status','closed']},1,0]}}}}]
}
function combine(users,tasks={},daily=[]){
 const rows=new Map(),ensure=id=>{
  const key=id==null?'unassigned':String(id)
  if(!rows.has(key))rows.set(key,{id:key,name:key==='unassigned'?'بدون مسئول':'عضو سابق یا غیرفعال',active:false,created:0,done:0,measured:0,onTime:0,open:0,late:0,reports:0,blockers:0})
  return rows.get(key)
 }
 for(const user of users){
  if(!permissionFor(user,'tasks')&&!permissionFor(user,'dailyreports'))continue
  const row=ensure(user._id);row.name=user.name||'عضو تیم';row.active=true
 }
 for(const [name,fields] of [['created',['created']],['done',['done','measured','onTime']],['open',['open','late']]])for(const item of tasks[name]||[]){const row=ensure(item._id);for(const key of fields)row[key]=Number(item[key])||0}
 for(const item of daily){const row=ensure(item._id);row.reports=Number(item.reports)||0;row.blockers=Number(item.blockers)||0}
 return [...rows.values()].map(row=>({...row,rate:row.measured?Math.round(row.onTime*100/row.measured):null})).sort((a,b)=>Number(b.active)-Number(a.active)||b.late-a.late||b.open-a.open||a.name.localeCompare(b.name,'fa'))
}
async function performance(input,now=new Date()){
 const range=rangeFor(input,now)
 const [users,taskRows,daily,tickets]=await Promise.all([
  User.find({isActive:true}).select('_id name role permissions').lean(),
  Task.aggregate(taskPipeline(range)),
  Report.aggregate([{$match:{day:{$gte:range.startDay,$lte:range.today}}},{$group:{_id:'$member',reports:{$sum:1},blockers:{$sum:{$cond:[{$ne:[{$ifNull:['$blockers','']},'']},1,0]}}}}]),
  Ticket.aggregate(ticketPipeline(range))
 ])
 const members=combine(users,taskRows[0],daily)
 const totals=Object.fromEntries(['created','done','measured','onTime','open','late','reports','blockers'].map(key=>[key,members.reduce((sum,row)=>sum+row[key],0)]))
 totals.rate=totals.measured?Math.round(totals.onTime*100/totals.measured):null
 const support=tickets[0]||{requests:0,replied:0,avgMinutes:null,closed:0}
 return {range,members,totals,support:{...support,avgMinutes:support.avgMinutes==null?null:Math.round(support.avgMinutes)}}
}
module.exports={rangeFor,taskPipeline,ticketPipeline,combine,performance}
