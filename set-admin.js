require('dotenv').config({ quiet: true })
const mongoose = require('mongoose')
const User = require('./models/user.model')

async function createAdmin() {
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, MONGO_URL } = process.env
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '') || !password || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (8 characters minimum, 72 bytes maximum)')
  }
  if (!MONGO_URL && process.env.NODE_ENV === 'production') throw new Error('Set MONGO_URL')
  await mongoose.connect(MONGO_URL || 'mongodb://127.0.0.1:27017/SoulWeb')
  await User.init()
  await User.create({ name: process.env.ADMIN_NAME || 'مدیر', email, password, role: 'admin' })
  console.log('Administrator created')
}

createAdmin().catch(error => {
  console.error(error.code === 11000 ? 'Account already exists' : error.message)
  process.exitCode = 1
}).finally(() => mongoose.disconnect())
