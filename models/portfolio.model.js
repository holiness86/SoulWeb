const mongoose = require('mongoose');

const portfolioSchema = new mongoose.Schema({
  slug: { type: String, unique: true, sparse: true },
  aliases: [String],
  title:       { type: String, required: true, trim: true },
  description: { type: String },
  caseProblem: {type:String,maxlength:2000},
  caseSolution: {type:String,maxlength:2000},
  caseOutcome: {type:String,maxlength:2000},
  coverImage:  { type: String, required: true },  // URL
  coverImageAlt: { type: String, trim: true, maxlength: 200 },
  images:      [{ type: String }],                // additional gallery URLs
  category: {
    type: String,
    required: true
  },
  techStack: [{ type: String }],
  client: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client'
  },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project'
  },
  liveUrl:   { type: String },
  isPublished: { type: Boolean, default: false },
  isFeatured:  { type: Boolean, default: false },
  order:       { type: Number, default: 0 }  ,      // display sort order
  views:{
    type:Number,
    default:0,
    min:0,
  },
  seoKeywords:{
    type:String,
    trim:true
  },metaDescription:{
    type:String,
    trim:true,
    maxlength:160
  }
}, { timestamps: true });

portfolioSchema.index({isPublished:1,order:1})

module.exports = mongoose.model('Portfolio', portfolioSchema);
