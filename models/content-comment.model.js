const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  privacyConsent: { version: String, purpose: String, acceptedAt: Date },
  targetType: { type: String, enum: ['blog', 'portfolio'], required: true, immutable: true },
  targetId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  targetTitle: { type: String, required: true, maxlength: 300 },
  authorName: { type: String, required: true, trim: true, maxlength: 80 },
  text: { type: String, required: true, trim: true, maxlength: 1500 },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', required: true },
  fingerprint: { type: String, required: true, select: false, immutable: true },
  moderatedAt: Date,
  moderatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true })
schema.index({ targetType: 1, targetId: 1, status: 1, createdAt: -1 })
schema.index({ status: 1, createdAt: -1 })
schema.index({ targetType: 1, targetId: 1, fingerprint: 1 }, { unique: true })
module.exports = mongoose.model('ContentComment', schema)
