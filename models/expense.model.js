const mongoose=require('mongoose')
const schema=new mongoose.Schema({
  title:{type:String,required:true,maxlength:140,trim:true},
  category:{type:String,enum:['hosting','payroll','marketing','tools','office','other'],required:true},
  amount:{type:Number,required:true,min:1,max:1e14,validate:Number.isSafeInteger},
  occurredAt:{type:Date,required:true},
  project:{type:mongoose.Schema.Types.ObjectId,ref:'Project'},
  notes:{type:String,maxlength:1000},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  voidedAt:Date,
  voidedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User'}
},{timestamps:true})
schema.index({occurredAt:-1,voidedAt:1})
module.exports=mongoose.model('Expense',schema)
