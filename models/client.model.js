const mongoose = require('mongoose');

const clientSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  category: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null
  },
  company: { type: String, trim: true },
  email: {
    type: String,
    lowercase: true,
    trim: true
  },
  address : { trim: true, type: String },
  phone: { type: String, trim: true },
  avatar: { type: String },
  notes: { type: String },
  isActive: { type: Boolean, default: true },
  sourceProspect: { type: mongoose.Schema.Types.ObjectId, ref: 'Prospect' }
}, { timestamps: true });

clientSchema.index({ email: 1 }, {
  name: 'unique_nonempty_client_email',
  unique: true,
  partialFilterExpression: { email: { $type: 'string', $gt: '' } }
});

clientSchema.index({ sourceProspect: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Client', clientSchema);
