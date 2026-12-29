const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: { type: String },
  clientUpdate: {type:String,maxlength:2000},
  clientUpdateAt: Date,
  clientUpdateFor: {type:mongoose.Schema.Types.ObjectId,ref:'Client'},
  client: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client',
    required: true
  },
  sourceProspect: { type: mongoose.Schema.Types.ObjectId, ref: 'Prospect' },
  category: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    required: true
  },
  techStack: [{ type: String }],   // e.g. ['Laravel', 'Vue', 'MySQL']
  status: {
    type: String,
    enum: ['active', 'review', 'done', 'hold', 'cancelled'],
    default: 'active'
  },
  progress: {
    type: Number,
    min: 0,
    max: 100,
    default: 0
  },
  deadline: { type: Date },
  startDate: { type: Date, default: Date.now },
  endDate: { type: Date },
  price: { type: Number, default: 0 },
  isPaid: { type: Boolean, default: false },
  tags: [{ type: String }],
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false ,
  }
}, { timestamps: true });

module.exports = mongoose.model('Project', projectSchema);