const mongoose=require('mongoose')
const schema=new mongoose.Schema({
 _id:String, rule:String, day:String,
 status:{type:String,enum:['running','complete','partial','failed']},
 attempts:{type:Number,default:0},lease:String,leaseUntil:Date,retryAt:Date,
 examined:Number,created:Number,skipped:Number,remaining:Number,message:String,
 startedAt:Date,finishedAt:Date,expires:{type:Date,expires:0}
},{timestamps:true})
schema.index({day:-1,rule:1})
module.exports=mongoose.model('AutomationRun',schema)
