const mongoose = require('mongoose');

const packageSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true    // e.g. "پکیج طلایی"
  },
  slug:        { type: String, unique: true },   // for URL
  aliases: [String],
  coverImage: String,
  coverImageAlt: { type: String, maxlength: 200 },
  label:       { type: String, trim: true },
  description: { type: String },
  price:       { type: Number, required: true, min: 0 },
  currency:    { type: String, default: 'IRR' },
  billingPeriod: { type:String,enum:['once','monthly','yearly'],default:'once' },
  duration:    { type: String },                 // e.g. "۱۴ روز کاری"
  features: [{ type: String }],                  // list of included features
  category: {
    type: String,
    enum: ['web', 'store', 'ui_ux', 'seo', 'maintenance', 'other'],
    default: 'web'
  },
  isActive:    { type: Boolean, default: true },
  isFeatured:  { type: Boolean, default: false },
  order:       { type: Number, default: 0 },
  sales:{
    type:Number,
    default:0,
    min:0,
  },
  views:{
    type:Number,
    default:0,
    min:0,
  }
}, { timestamps: true });

packageSchema.index({isActive:1,order:1,createdAt:-1})

module.exports = mongoose.model('Package', packageSchema);
