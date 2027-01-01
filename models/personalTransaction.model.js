const mongoose=require('mongoose')
const user={type:mongoose.Schema.Types.ObjectId,ref:'User',required:true}
const schema=new mongoose.Schema({
  member:user,
  memberName:{type:String,required:true},
  kind:{type:String,enum:['withdraw','repay'],required:true},
  amount:{type:Number,required:true,min:1,max:1e14,validate:Number.isSafeInteger},
  occurredAt:{type:Date,required:true},
  notes:{type:String,maxlength:1000},
  createdBy:user,
  voidedAt:Date,
  voidedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User'}
},{timestamps:true})
schema.index({member:1,occurredAt:-1,_id:-1})
schema.index({occurredAt:-1,_id:-1})
module.exports=mongoose.model('PersonalTransaction',schema)
