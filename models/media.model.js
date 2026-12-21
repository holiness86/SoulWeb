const mongoose = require('mongoose');

const mediaSchema = new mongoose.Schema({
  url: { type: String, required: true, unique: true },
  filename: { type: String, required: true },
  originalName: { type: String, default: '' },
  mimeType: { type: String, required: true },
  size: { type: Number, default: 0 },
  title: { type: String, trim: true, maxlength: 180, default: '' },
  caption: { type: String, trim: true, maxlength: 300, default: '' },
  alt: { type: String, trim: true, maxlength: 200, default: '' },
  description: { type: String, trim: true, maxlength: 500, default: '' }
}, { timestamps: true });

mediaSchema.index({ createdAt: -1, _id: -1 });

module.exports = mongoose.model('Media', mediaSchema);
