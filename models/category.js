const mongoose = require('mongoose')

const categorySchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'عنوان دسته‌بندی را وارد کنید'],
    trim: true,
    maxlength: [60, 'عنوان را در حداکثر ۶۰ نویسه بنویسید']
  },

  slug: {
    type: String,
    required: [false, 'نامک را وارد کنید'],
    trim: true
  },

  type: {
    type: String,
    required: true,
    enum: ['service', 'project', 'portfolio', 'blog']
  },

  // description: {
  //   type: String,
  //   default: '',
  //   trim: true,
  //   maxlength: [300, 'توضیحات نمی‌تواند بیشتر از ۳۰۰ کاراکتر باشد']
  // },

  icon: {
    type: String,
    default: 'bi-folder'
  },

  color: {
    type: String,
    default: 'var(--accent)'
  },

  gradient: {
    type: String,
    default: 'var(--grad-main)'
  },

  order: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true },

  // order: {
  //   type: Number,
  //   default: 0
  // },

  // isActive: {
  //   type: Boolean,
  //   default: true
  // }
}, {
  timestamps: true
})

categorySchema.index({ type: 1, slug: 1 }, { unique: true })
// categorySchema.index({ type: 1, order: 1 })

module.exports = mongoose.model('Category', categorySchema)
