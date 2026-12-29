const mongoose=require('mongoose')
const schema=new mongoose.Schema({
 _id:String,
 rules:{type:Map,of:Boolean,default:{}},
 morning:{type:String,default:'09:00',match:/^(?:[01]\d|2[0-3]):[0-5]\d$/},
 reportTime:{type:String,default:'17:00',match:/^(?:[01]\d|2[0-3]):[0-5]\d$/},
 weekdays:{type:[Number],default:[6,0,1,2,3,4]},
 updatedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User'}
},{timestamps:true})
module.exports=mongoose.model('TeamAutomation',schema)
