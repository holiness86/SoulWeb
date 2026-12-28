const mongoose=require('mongoose')
const schema=new mongoose.Schema({
 member:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
 day:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/},
 completed:{type:String,maxlength:3000,required:true,trim:true},
 next:{type:String,maxlength:3000,trim:true},
 blockers:{type:String,maxlength:3000,trim:true},
 submittedAt:{type:Date,required:true}
},{timestamps:true})
schema.index({member:1,day:1},{unique:true})
schema.index({day:1})
module.exports=mongoose.model('DailyReport',schema)
