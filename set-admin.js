require('dotenv').config({ quiet: true })
const mongoose = require('mongoose')
const User = require('./models/user.model')

async function createAdmin() {
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '') || !password || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (8 characters minimum, 72 bytes maximum)')
  }
  await mongoose.connect(require('./mongo-url')())
  await User.init()
  await User.create({ name: process.env.ADMIN_NAME || 'مدیر', email, password, role: 'admin' })
  console.log('Administrator created')
}

createAdmin().catch(error => {
  console.error(error.code === 11000 ? 'Account already exists' : error.message)
  process.exitCode = 1
}).finally(() => mongoose.disconnect())
