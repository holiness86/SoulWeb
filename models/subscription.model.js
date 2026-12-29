const mongoose=require('mongoose')
const schema=new mongoose.Schema({
 client:{type:mongoose.Schema.Types.ObjectId,ref:'Client',required:true},
 plan:{type:mongoose.Schema.Types.ObjectId,ref:'Package',required:true},
 title:{type:String,required:true,maxlength:200},
 amount:{type:Number,required:true,min:1,validate:Number.isSafeInteger},
 period:{type:String,enum:['monthly','yearly'],required:true},
 anchorDay:{type:Number,required:true,min:1,max:31},
 nextRenewal:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/},
 active:{type:Boolean,default:true},
 automationLastDay:String,
 createdBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true}
},{timestamps:true})
schema.index({active:1,nextRenewal:1})
module.exports=mongoose.model('Subscription',schema)
