const mongoose = require('mongoose')
const fs = require('node:fs/promises')
const path = require('node:path')

// Only application collections. Session data, migration journals and jobs are private.
function collections(db) {
  return [...new Set(mongoose.modelNames().map(name => mongoose.model(name).collection.name))]
    .map(name => db.collection(name))
}

async function referenced(db, url, ignoreMedia = false) {
  for (const collection of collections(db)) {
    if (ignoreMedia && collection.collectionName === mongoose.model('Media').collection.name) continue
    const filter = collection.collectionName === 'adminundos' ? { expires: { $gt: new Date() } } : {}
    for await (const doc of collection.find(filter).batchSize(50)) {
      if (JSON.stringify(doc).includes(url)) return true
    }
  }
  return false
}

// Only direct uploads are owned by the content record. Library items are reusable.
async function retire(url) {
  if (!/^\/uploads\/(blog|portfolio)\/[a-f0-9-]{36}\.(webp|gif|png)$/.test(url)) return
  try {
    await mongoose.connection.db.collection('retiredImages').updateOne({ _id: url },
      { $set: { after: new Date(Date.now() + 65 * 60000) } }, { upsert: true })
  } catch (error) { console.error('Cover cleanup scheduling failed', error.message) }
}

async function sweep(db = mongoose.connection.db, root = require('./upload-storage').root) {
  const jobs = db.collection('retiredImages')
  for await (const job of jobs.find({ after: { $lte: new Date() } }).limit(25)) {
    if (!/^\/uploads\/(blog|portfolio)\/[a-f0-9-]{36}\.(webp|gif|png)$/.test(job._id)) continue
    const journal = db.collection('webpMigration')
    if (!await journal.findOne({ $or: [{ _id: job._id }, { target: job._id }] }) &&
        !await referenced(db, job._id)) {
      await fs.rm(path.join(root, job._id.slice('/uploads/'.length)), { force: true })
    }
    await jobs.deleteOne(job)
  }
}

function start() {
  async function run() {
    try { await sweep() } catch (err) { console.error('Cover cleanup failed', err.message) }
    setTimeout(run, 15 * 60000).unref()
  }
  run()
}

module.exports = { collections, referenced, retire, sweep, start }
