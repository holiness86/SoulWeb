const session = require('express-session')
const { MongoStore } = require('connect-mongo')
const { randomBytes } = require('node:crypto')

module.exports = ({ production, mongoUrl }) => session({
  secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
  store: mongoUrl ? MongoStore.create({ mongoUrl }) : undefined,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: production,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 86400000
  }
})
