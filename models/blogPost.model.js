const mongoose = require('mongoose');

const blogPostSchema = new mongoose.Schema({
  title:       { type: String, required: true, trim: true },
  slug:        { type: String, unique: true, required: true, trim: true, lowercase: true },
  excerpt:     { type: String, maxlength: 300 },
  body:        { type: String, required: true },  // HTML or Markdown
  coverImage:  { type: String },
  coverImageAlt: { type: String, trim: true, maxlength: 200 },
  // author: {
  //   type: mongoose.Schema.Types.ObjectId,
  //   ref: 'User',
  //   required: true
  // },
  author: { type: String, required: true },
  tags:        [{ type: String }],
  category:    { type: String },
  readingTime: { type: Number },                  // minutes — can be auto-calculated
  views:       { type: Number, default: 0 },
  status: {
    type: String,
    enum: ['draft', 'published', 'archived'],
    default: 'draft'
  },
  plannedDate: {type:String,match:/^\d{4}-\d{2}-\d{2}$/},
  publishedAt: { type: Date }
}, { timestamps: true });

blogPostSchema.index({status:1,publishedAt:-1,createdAt:-1,_id:-1})

// Auto-set publishedAt when status changes to published
blogPostSchema.pre('save', function() {
  if (this.isModified('status') && this.status === 'published' && !this.publishedAt) {
    this.publishedAt = new Date();
  }
});

module.exports = mongoose.model('BlogPost', blogPostSchema);
