const Task=require('../models/task.model')
const Invoice=require('../models/invoice.model')
const Expense=require('../models/expense.model')
const {taskScope}=require('./task-access')
const {dateKey}=require('./crm')
const {period}=require('./finance')
function invoiceSummary(rows) {
  const sums={draft:0,paid:0,sent:0,overdue:0,cancelled:0}
  for(const row of rows) if(Object.hasOwn(sums,row._id)) sums[row._id]=Number(row.total)||0
  return {...sums,receivables:sums.sent+sums.overdue,billed:sums.paid+sums.sent+sums.overdue}
}
async function projectWorkspace(req,res,project) {
  const access=res.locals.access, filter={project:project._id}
  const taskQuery=async()=>{
    const scope={...filter,...taskScope(req,res)}
    const today = new Date(dateKey()+'T00:00:00+03:30')
    const [rows,total,done,doing,overdue]=await Promise.all([
      Task.find(scope).populate('assignedTo','name').select('title priority isDone workState dueDate assignedTo').sort({isDone:1,dueDate:1,createdAt:-1}).limit(30).lean(),
      Task.countDocuments(scope),Task.countDocuments({...scope,isDone:true}),
      Task.countDocuments({...scope,isDone:false,workState:'doing'}),
      Task.countDocuments({...scope,isDone:false,dueDate:{$ne:null,$lt:today}})
    ])
    return {rows,total,done,doing,overdue,percent:total?Math.round(done/total*100):0}
  }
  const invoiceQuery=async()=>{
    const rows=await Invoice.aggregate([{$match:filter},{$group:{_id:'$status',total:{$sum:'$total'},count:{$sum:1}}}])
    // Existing statuses determine billed, paid and outstanding sums. Drafts and cancelled invoices are not revenue.
    const summary=invoiceSummary(rows)
    const records=access('invoices')?await Invoice.find(filter).select('invoiceNumber status total issueDate dueDate').sort({createdAt:-1}).limit(30).lean():null
    return {...summary,rows:records,total:rows.reduce((n,row)=>n+row.count,0)}
  }
  const expenseQuery=async()=>{
    const [rows,totals,total]=await Promise.all([
      Expense.find(filter).select('title category amount occurredAt voidedAt').sort({occurredAt:-1}).limit(30).lean(),
      Expense.aggregate([{$match:{...filter,voidedAt:null}},{$group:{_id:null,total:{$sum:'$amount'}}}]),
      Expense.countDocuments(filter)
    ])
    return {rows,total,cost:totals[0]?.total||0,month:period().key}
  }
  const [tasks,invoices,expenses]=await Promise.all([
    access('tasks')?taskQuery():null,
    access('invoices')||access('finance')?invoiceQuery():null,
    access('finance')?expenseQuery():null
  ])
  return {tasks,invoices,expenses,net:expenses&&invoices?invoices.paid-expenses.cost:null}
}
module.exports={projectWorkspace,invoiceSummary}
