module.exports = function mongoUrl(env = process.env) {
  for (const key of ['MONGO_URL', 'MONGODB_URI', 'MONGODB_URL', 'MONGO_URI']) {
    const value = env[key]?.trim()
    if (value) return value
  }
  if (env.NODE_ENV === 'development' || (!env.NODE_ENV && env.npm_lifecycle_event === 'dev')) {
    return 'mongodb://127.0.0.1:27017/SoulWeb'
  }
  throw new Error('Set MONGO_URL to the MongoDB connection string in your hosting environment')
}
