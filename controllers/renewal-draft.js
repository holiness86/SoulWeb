const Subscription=require('../models/subscription.model')
const Client=require('../models/client.model')
const Invoice=require('../models/invoice.model')
const {dateKey,validDateKey}=require('./crm')
const {nextRenewal}=require('./subscriptions')
async function createRenewalDraft({id,renewal,today=dateKey(),actor,automatic=false}) {
 const sub=await Subscription.findOne({_id:id,active:true,nextRenewal:renewal}).lean()
 if(!sub||!validDateKey(renewal)||renewal>today||!Number.isSafeInteger(sub.amount)||sub.amount<1||
    (automatic&&sub.automationLastDay===today)||!await Client.exists({_id:sub.client,isActive:true}))return {state:'skipped'}
 const next=nextRenewal(renewal,sub.period,sub.anchorDay)
 if(!next||next<=renewal)return {state:'skipped'}
 const number='SUB-'+sub._id+'-'+renewal
 let invoice=await Invoice.findOne({invoiceNumber:number}).lean(),created=false
 if(!invoice){
  try{
   invoice=await Invoice.create({invoiceNumber:number,client:sub.client,subscription:sub._id,renewalDate:renewal,status:'draft',
     dueDate:new Date(renewal+'T12:00:00+03:30'),items:[{description:sub.title,quantity:1,unitPrice:sub.amount}],
     ...(automatic?{automationSource:'subscription-renewal'}:{createdBy:actor})})
   created=true
  }catch(err){if(err.code!==11000)throw err;invoice=await Invoice.findOne({invoiceNumber:number}).lean()}
 }
 if(!invoice||String(invoice.client)!==String(sub.client)||String(invoice.subscription)!==String(sub._id)||invoice.renewalDate!==renewal)return {state:'conflict'}
 const advanced=await Subscription.updateOne({_id:sub._id,client:sub.client,active:true,nextRenewal:renewal,
  ...(automatic?{automationLastDay:{$ne:today}}:{})},{$set:{nextRenewal:next,automationLastDay:today}})
 if(created)await require('../push').invoice(invoice).catch(()=>{})
 return {state:'ready',invoice,created,advanced:!!advanced.matchedCount}
}
module.exports={createRenewalDraft}
