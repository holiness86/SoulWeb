const { dateKey } = require('./crm')
const moment=require('jalali-moment')
const formatter = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
function occurrence(rule, instant = new Date()) {
  if (!rule.active) return null
  const date = dateKey(instant)
  if (rule.lastOccurrence === date || formatter.format(instant) < rule.time) return null
  const utc = new Date(date+'T12:00:00Z')
  if (rule.frequency === 'weekly' && utc.getUTCDay() !== rule.weekday) return null
  if (rule.frequency === 'monthly') {
    const last = new Date(Date.UTC(utc.getUTCFullYear(),utc.getUTCMonth()+1,0)).getUTCDate()
    if (utc.getUTCDate() !== Math.min(rule.monthday,last)) return null
  }
  if(rule.frequency==='monthlyJalali'){
    const current=moment(date,'YYYY-MM-DD',true).locale('en')
    const last=current.clone().endOf('jMonth').jDate()
    if(current.jDate()!==Math.min(rule.monthday,last))return null
  }
  return date
}
async function generate(instant = new Date()) {
  const Task = require('../models/task.model')
  const Rule = require('../models/recurringTask.model')
  const User = require('../models/user.model')
  const Project = require('../models/project.model')
  const { eligibleAssignee } = require('./task-access')
  const rules = await Rule.find({active:true}).lean()
  for (const rule of rules) {
    try{
    const day = occurrence(rule,instant)
    if (!day || !await User.exists({_id:rule.assignedTo,...eligibleAssignee})) continue
    if(rule.project&&!await Project.exists({_id:rule.project,status:{$in:['active','review']}}))continue
    const filter = {recurringTask:rule._id,occurrenceDate:day}
    try {
      const result = await Task.updateOne(filter,{$setOnInsert:{...filter,title:rule.title,assignedTo:rule.assignedTo,createdBy:rule.createdBy,...(rule.project?{project:rule.project}:{}),priority:rule.priority,dueDate:new Date(day+'T12:00:00Z'),isDone:false,workState:'todo'}},{upsert:true,runValidators:true})
      if (result.upsertedCount) {
        const task = await Task.findOne(filter)
        if (task) await require('../push').task(task).catch(()=>{})
      }
    } catch(error) { if(error.code!==11000) throw error }
    await Rule.updateOne({_id:rule._id,active:true,lastOccurrence:{$ne:day}},{$set:{lastOccurrence:day}})
    }catch(error){console.warn('Recurring task rule failed',error.name)}
  }
}
function start() {
  let busy = false
  async function tick() {
    if (busy) return
    busy = true
    try { await generate() } catch(error) { console.warn('Recurring task generation failed',error.name) }
    finally { busy = false }
  }
  tick()
  setInterval(tick,60_000).unref()
}
module.exports = { occurrence, generate, start }
