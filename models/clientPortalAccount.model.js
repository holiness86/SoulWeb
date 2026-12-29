const mongoose=require('mongoose')
const schema=new mongoose.Schema({
 client:{type:mongoose.Schema.Types.ObjectId,ref:'Client',required:true,unique:true},
 email:{type:String,required:true,trim:true,lowercase:true,maxlength:254},
 enabled:{type:Boolean,default:false},
 version:{type:Number,default:0},
 passwordHash:{type:String,select:false},
 activationHash:{type:String,select:false},
 activationExpiresAt:Date,
 activatedAt:Date,
 lastLoginAt:Date
},{timestamps:true})
module.exports=mongoose.model('ClientPortalAccount',schema)
