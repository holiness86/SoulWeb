const router=require('express').Router()
const mongoose=require('mongoose')
const {randomUUID}=require('node:crypto')
const Expense=require('../models/expense.model')
const Invoice=require('../models/invoice.model')
const {requireAdminAuth}=require('../middlewares/auth')
const {period,expenseFields}=require('../controllers/finance')
const {toEnglishDigits}=require('../controllers/normalize')
const path='/sw-admin/finance'
const categories={hosting:'هاست و دامنه',payroll:'حقوق و دستمزد',marketing:'بازاریابی',tools:'نرم افزار و ابزار',office:'هزینه اداری',other:'سایر'}
router.get(path,requireAdminAuth,async(req,res)=>{
  const range=period(toEnglishDigits(req.query.month))
  if(!range)return res.status(400).send('ماه را در قالب ۱۴۰۵/۱۰ وارد کنید')
  const filter={occurredAt:{$gte:range.start,$lt:range.end}}
  const [expenses,expenseTotals,paid,receivables]=await Promise.all([
    Expense.find(filter).sort({occurredAt:-1,_id:-1}).limit(200).lean(),
    Expense.aggregate([{$match:{...filter,voidedAt:null}},{$group:{_id:null,total:{$sum:'$amount'}}}]),
    Invoice.aggregate([{$match:{status:'paid'}},{$addFields:{effectivePaidAt:{$ifNull:['$paidAt',{$ifNull:['$issueDate','$createdAt']}]}}},{$match:{effectivePaidAt:{$gte:range.start,$lt:range.end}}},{$group:{_id:null,total:{$sum:'$total'}}}]),
    Invoice.aggregate([{$match:{status:{$in:['sent','overdue']}}},{$group:{_id:null,total:{$sum:'$total'},overdue:{$sum:{$cond:[{$or:[{$eq:['$status','overdue']},{$and:[{$ne:[{$ifNull:['$dueDate',null]},null]},{$lt:['$dueDate',new Date()]}]}]},'$total',0]}}}}])
  ])
  const revenue=paid[0]?.total||0, cost=expenseTotals[0]?.total||0
  req.session.financeToken ||= randomUUID()
  res.render('admin/Finance',{path,range,categories,expenses,revenue,cost,net:revenue-cost,receivables:receivables[0]||{total:0,overdue:0},token:req.session.financeToken})
})
router.post(path,requireAdminAuth,async(req,res)=>{
  const b=req.body||{}
  if(!b.token||b.token!==req.session.financeToken)return res.sendStatus(403)
  const fields=expenseFields({...b,amount:toEnglishDigits(b.amount)})
  if(!fields)return res.status(400).send('عنوان، مبلغ، دسته و تاریخ را بررسی کنید')
  await Expense.create({...fields,createdBy:req.session.user.id})
  res.redirect(303,path+'?month='+encodeURIComponent(period(b.month)?.key||period().key))
})
router.post(path+'/:id/void',requireAdminAuth,async(req,res)=>{
  if(!req.body?.token||req.body.token!==req.session.financeToken)return res.sendStatus(403)
  if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
  const result=await Expense.updateOne({_id:req.params.id,voidedAt:null},{$set:{voidedAt:new Date(),voidedBy:req.session.user.id}})
  if(!result.matchedCount)return res.sendStatus(404)
  res.redirect(303,path+'?month='+encodeURIComponent(period(req.body.month)?.key||period().key))
})
module.exports=router
