const {Types}=require('mongoose')
const {dateKey}=require('./crm')
const Project=require('../models/project.model')
const Task=require('../models/task.model')
const Prospect=require('../models/prospect.model')
const Invoice=require('../models/invoice.model')
const Ticket=require('../models/Ticket.model')
const DailyReport=require('../models/dailyReport.model')

// Small, bounded operational queues. A failed optional query is shown as unavailable, not zero.
async function managementAttention(req,res,now=new Date()){
  const {access,manageAccounts}=res.locals
  const today=dateKey(now), start=new Date(today+'T00:00:00+03:30'), soon=new Date(start.getTime()+8*86400000)
  const person=manageAccounts?{}:{assignedTo:new Types.ObjectId(req.session.user.id)}
  const jobs=[]
  function queue(permission,Model,filter,config,projection,sort,details=true){
    if(!access(permission))return
    jobs.push((async()=>{
      try{
        const [result]=await Model.aggregate([{$match:filter},{$facet:{
          count:[{$count:'value'}],
          ...(details?{items:[{$sort:sort},{$limit:3},{$project:projection}]}:{})
        }}])
        const count=result?.count?.[0]?.value||0
        const rows=details?(result?.items||[]).map(row=>({...row,href:config.itemHref(row)})):[]
        return {...config,count,rows,unavailable:false}
      }catch(error){console.warn('Management queue unavailable',permission,error.name);return {...config,count:null,rows:[],unavailable:true}}
    })())
  }
  queue('tasks',Task,{...person,isDone:false,dueDate:{$type:'date',$lt:soon}},
    {key:'tasks',label:manageAccounts?'وظایف نزدیک و معوق':'موعدهای من',icon:'bi-list-check',tone:'danger',href:'/sw-admin/tasks',itemHref:r=>'/sw-admin/tasks#'+r._id,description:'تا پایان ۷ روز آینده'},
    {title:1,date:'$dueDate',meta:'$priority'},{dueDate:1,createdAt:1,_id:1})
  queue('projects',Project,{status:{$in:['active','review','hold']},deadline:{$type:'date',$lt:soon}},
    {key:'projects',label:'موعدهای پروژه',icon:'bi-kanban',tone:'warn',href:'/sw-admin/projects',itemHref:r=>'/sw-admin/projects/'+r._id,description:'سررسید گذشته یا تا ۷ روز آینده'},
    {title:1,date:'$deadline',meta:'$status'},{deadline:1,_id:1})
  queue('prospects',Prospect,{client:null,stage:{$nin:['توافق شد','عدم همکاری']},nextFollowUp:{$gt:'',$lte:today}},
    {key:'crm',label:'پیگیری CRM',icon:'bi-person-lines-fill',tone:'accent',href:'/sw-admin/prospects?follow=due',itemHref:r=>'/sw-admin/prospects/'+r._id,description:'پیگیری امروز و عقب افتاده'},
    {title:{$concat:[{$ifNull:['$firstName','']},' ',{$ifNull:['$lastName','']}]},date:'$nextFollowUp',meta:'$stage'},{nextFollowUp:1,_id:1})
  queue('tickets',Ticket,{...person,status:'open',priority:'urgent'},
    {key:'tickets',label:manageAccounts?'تیکت های فوری':'تیکت های فوری من',icon:'bi-chat-dots-fill',tone:'danger',href:'/sw-admin/tickets',itemHref:r=>'/sw-admin/tickets#'+r._id,description:'باز و نیازمند پاسخ'},
    {title:'$subject',date:'$createdAt',meta:'$ticketNo'},{createdAt:1,_id:1})
  if(access('invoices')||access('finance'))queue(access('invoices')?'invoices':'finance',Invoice,
    {$or:[{status:'overdue'},{status:'sent',dueDate:{$type:'date',$lt:start}}]},
    {key:'invoices',label:'مطالبات معوق',icon:'bi-receipt',tone:'warn',href:access('invoices')?'/sw-admin/invoices':'/sw-admin/finance',itemHref:r=>'/sw-admin/invoices#'+r._id,description:'فاکتورهای پرداخت نشده'},
    {title:'$invoiceNumber',date:'$dueDate',amount:'$total'},{dueDate:1,_id:1},!!access('invoices'))
  if(access('dailyreports'))queue('dailyreports',DailyReport,{day:today,blockers:{$type:'string',$ne:''},...(manageAccounts?{}:{member:new Types.ObjectId(req.session.user.id)})},
    {key:'blockers',label:'موانع گزارش روزانه',icon:'bi-exclamation-circle',tone:'warn',href:'/sw-admin/dailyreports?day='+today,itemHref:()=>'/sw-admin/dailyreports?day='+today,description:'گزارش های امروز با مانع ثبت شده'},
    {title:{$substrCP:['$blockers',0,80]},date:'$day'},{submittedAt:-1,_id:1})
  return Promise.all(jobs)
}
module.exports={managementAttention}
