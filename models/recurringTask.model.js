const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  title: {type:String, required:true, maxlength:140, trim:true},
  assignedTo:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  project:{type:mongoose.Schema.Types.ObjectId,ref:'Project'},
  frequency:{type:String,enum:['daily','weekly','monthly','monthlyJalali'],required:true},
  weekday:{type:Number,min:0,max:6},
  monthday:{type:Number,min:1,max:31},
  time:{type:String,required:true,match:/^(?:[01]\d|2[0-3]):[0-5]\d$/},
  priority:{type:String,enum:['low','medium','high'],default:'medium'},
  active:{type:Boolean,default:true},
  lastOccurrence:String
},{timestamps:true})
module.exports = mongoose.model('RecurringTask',schema)
