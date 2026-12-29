const router=require('express').Router()
const mongoose=require('mongoose')
const {randomUUID}=require('node:crypto')
const Expense=require('../models/expense.model')
const Invoice=require('../models/invoice.model')
const Project=require('../models/project.model')
const {requireAdminAuth}=require('../middlewares/auth')
const {period,expenseFields}=require('../controllers/finance')
const {toEnglishDigits}=require('../controllers/normalize')
const path='/sw-admin/finance'
const categories={hosting:'هاست و دامنه',payroll:'حقوق و دستمزد',marketing:'بازاریابی',tools:'نرم افزار و ابزار',office:'هزینه اداری',other:'سایر'}
const context=b=>path+'?'+new URLSearchParams({month:period(b.month)?.key||period().key,...(mongoose.isObjectIdOrHexString(b.scopeProject)?{project:b.scopeProject}:{})})
async function projectValue(req,res,value){
  if(value===undefined||value==='')return {valid:true,id:null}
  if(!res.locals.access('projects'))return {valid:false,status:403}
  if(typeof value!=='string'||!mongoose.isObjectIdOrHexString(value)||!await Project.exists({_id:value}))return {valid:false,status:400}
  return {valid:true,id:value}
}
router.get(path,requireAdminAuth,async(req,res)=>{
  const range=period(toEnglishDigits(req.query.month))
  if(!range)return res.status(400).send('ماه را در قالب ۱۴۰۵/۱۰ وارد کنید')
  const chosen=await projectValue(req,res,req.query.project)
  if(!chosen.valid)return res.sendStatus(chosen.status)
  const projectFilter=chosen.id||''
  const scope=projectFilter?{project:new mongoose.Types.ObjectId(projectFilter)}:{}
  const filter={...scope,occurredAt:{$gte:range.start,$lt:range.end}}
  let expenseQuery=Expense.find(filter)
  if(res.locals.access('projects'))expenseQuery=expenseQuery.populate('project','title')
  const [expenses,expenseTotals,paid,receivables,projects]=await Promise.all([
    expenseQuery.sort({occurredAt:-1,_id:-1}).limit(200).lean(),
    Expense.aggregate([{$match:{...filter,voidedAt:null}},{$group:{_id:null,total:{$sum:'$amount'}}}]),
    Invoice.aggregate([{$match:{...scope,status:'paid'}},{$addFields:{effectivePaidAt:{$ifNull:['$paidAt',{$ifNull:['$issueDate','$createdAt']}]}}},{$match:{effectivePaidAt:{$gte:range.start,$lt:range.end}}},{$group:{_id:null,total:{$sum:'$total'}}}]),
    Invoice.aggregate([{$match:{...scope,status:{$in:['sent','overdue']}}},{$group:{_id:null,total:{$sum:'$total'},overdue:{$sum:{$cond:[{$or:[{$eq:['$status','overdue']},{$and:[{$ne:[{$ifNull:['$dueDate',null]},null]},{$lt:['$dueDate',new Date()]}]}]},'$total',0]}}}}]),
    res.locals.access('projects')?Project.find().select('title').sort({title:1}).lean():[]
  ])
  let linkExpense=null
  if(req.query.link!==undefined){
    if(res.locals.readOnly||!res.locals.access('projects'))return res.sendStatus(403)
    if(!mongoose.isObjectIdOrHexString(req.query.link))return res.sendStatus(404)
    linkExpense=await Expense.findOne({_id:req.query.link,...filter,voidedAt:null}).lean()
    if(!linkExpense)return res.sendStatus(404)
  }
  const revenue=paid[0]?.total||0, cost=expenseTotals[0]?.total||0
  req.session.financeToken ||= randomUUID()
  res.render('admin/Finance',{path,range,categories,expenses,revenue,cost,net:revenue-cost,receivables:receivables[0]||{total:0,overdue:0},token:req.session.financeToken,projects,projectFilter,linkExpense})
})
router.post(path,requireAdminAuth,async(req,res)=>{
  const b=req.body||{}
  if(!b.token||b.token!==req.session.financeToken)return res.sendStatus(403)
  const fields=expenseFields({...b,amount:toEnglishDigits(b.amount)})
  if(!fields)return res.status(400).send('عنوان، مبلغ، دسته و تاریخ را بررسی کنید')
  const chosen=await projectValue(req,res,b.project)
  if(!chosen.valid)return res.sendStatus(chosen.status)
  await Expense.create({...fields,...(chosen.id?{project:chosen.id}:{}),createdBy:req.session.user.id})
  req.actionNotice={message:'هزینه ثبت شد.'}
  res.redirect(303,context(b))
})
router.post(path+'/:id/project',requireAdminAuth,async(req,res)=>{
  const b=req.body||{}
  if(!b.token||b.token!==req.session.financeToken||!res.locals.access('projects'))return res.sendStatus(403)
  if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
  if(typeof b.project!=='string')return res.sendStatus(400)
  const chosen=await projectValue(req,res,b.project)
  if(!chosen.valid)return res.sendStatus(chosen.status)
  const result=await Expense.updateOne({_id:req.params.id,voidedAt:null},chosen.id?{$set:{project:chosen.id}}:{$unset:{project:1}})
  if(!result.matchedCount)return res.sendStatus(404)
  req.actionNotice={message:'ارتباط پروژه هزینه ذخیره شد.'}
  res.redirect(303,context(b))
})
router.post(path+'/:id/void',requireAdminAuth,async(req,res)=>{
  if(!req.body?.token||req.body.token!==req.session.financeToken)return res.sendStatus(403)
  if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
  const result=await Expense.updateOne({_id:req.params.id,voidedAt:null},{$set:{voidedAt:new Date(),voidedBy:req.session.user.id}})
  if(!result.matchedCount)return res.sendStatus(404)
  req.actionNotice={message:'هزینه ابطال شد.'}
  res.redirect(303,context(req.body))
})
module.exports=router
