const mongoose = require('mongoose')

module.exports = mongoose.model('Service', new mongoose.Schema({
  title: { type: String, trim: true, required: true, maxlength: 120 },
  slug: { type: String, required: true, unique: true },
  aliases: [String],
  legacyKey: String,
  summary: { type: String, maxlength: 300 },
  description: { type: String, maxlength: 10000 },
  deliverables: { type: String, maxlength: 2000 },
  process: { type: String, maxlength: 2000 },
  category: { type: String, maxlength: 300 },
  portfolioCategory: { type: String, maxlength: 120 },
  icon: { type: String, match: /^[a-z0-9-]{1,60}$/ },
  coverImage: String,
  coverImageAlt: { type: String, maxlength: 200 },
  published: { type: Boolean, default: false },
  order: { type: Number, min: 0, default: 0 }
}, { timestamps: true }))
