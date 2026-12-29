const mongoose = require('mongoose');
const bcrypt   = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    trim: true
  },
  password: {
    type: String,
    required: true,
    minlength: 8,
    select: false          // by default, password is not returned in queries
  },
  role: {
    type: String,
    enum: ['admin', 'editor', 'accountant'],
    default: 'admin'
  },
  permissions: { type: Map, of: { type: String, enum: ['view', 'edit'] }, default: undefined },
  notificationPreferences: { type: Map, of: Boolean, default: undefined },
  avatar: { type: String },  // URL or base64
  accessVersion: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

// Hash password before save
userSchema.pre('save', async function() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

// Compare password helper
userSchema.methods.comparePassword = function(candidate) {
  return bcrypt.compare(candidate, this.password);
};

module.exports = mongoose.model('User', userSchema);
