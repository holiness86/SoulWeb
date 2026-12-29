const mongoose = require('mongoose')

const stages = ['جدید', 'در حال مذاکره', 'پیشنهاد ارسال شد', 'نیاز به پیگیری', 'توافق شد', 'عدم همکاری']
const report = new mongoose.Schema({
  text: { type: String, required: true, maxlength: 10000 },
  author: { type: String, required: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  stage: { type: String, enum: stages, required: true },
  createdAt: { type: Date, default: Date.now }
})
const prospect = new mongoose.Schema({
  firstName: { type: String, required: true, maxlength: 100 },
  lastName: { type: String, required: true, maxlength: 100 },
  phone: { type: String, required: true, match: /^\+?\d{7,15}$/ },
  company: { type: String, maxlength: 150 },
  email: { type: String, maxlength: 254, lowercase: true, trim: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  sourceTicket: { type: mongoose.Schema.Types.ObjectId, ref: 'Ticket' },
  need: { type: String, maxlength: 300 },
  stage: { type: String, enum: stages, required: true },
  nextFollowUp: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
  client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client' },
  convertedAt: Date,
  reports: [report]
}, { timestamps: true })
prospect.index({ updatedAt: -1, _id: -1 })
prospect.index({ nextFollowUp: 1, stage: 1 })
prospect.index({ client: 1 })
prospect.statics.stages = stages
module.exports = mongoose.model('Prospect', prospect)
