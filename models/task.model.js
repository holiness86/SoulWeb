const mongoose = require('mongoose');

const taskSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    maxlength: 140,
    trim: true
  },
  description: { type: String },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high'],
    default: 'medium'
  },
  isDone:  { type: Boolean, default: false },
  workState: { type: String, enum: ['todo','doing'], default:'todo' },
  recurringTask: { type: mongoose.Schema.Types.ObjectId, ref:'RecurringTask' },
  occurrenceDate: String,
  doneAt:  { type: Date },
  dueDate: { type: Date },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project'    // optional — task can be global or linked to a project
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, { timestamps: true });

taskSchema.index({ isDone: 1, dueDate: 1 })
taskSchema.index({ recurringTask:1, occurrenceDate:1 }, {unique:true,partialFilterExpression:{recurringTask:{$type:'objectId'},occurrenceDate:{$type:'string'}}})

// Auto-set doneAt when task is marked done
taskSchema.pre('save', function() {
  if (this.isModified('isDone') && this.isDone && !this.doneAt) {
    this.doneAt = new Date();
  }
});

module.exports = mongoose.model('Task', taskSchema);
