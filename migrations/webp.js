const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const { optimize } = require('../image-service')
const { collections } = require('../image-references')

const hash = data => createHash('sha256').update(data).digest('hex')
const escape = text => text.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&')
const sections = ['media', 'blog', 'portfolio', 'banners']
const metadata = ['filename', 'originalName', 'size', 'mimeType']

function localPath(root, url) {
  const [, prefix, section, name, extra] = url.split('/')
  if (prefix !== 'uploads' || !sections.includes(section) || extra !== undefined ||
      !name || /[\\:]/.test(name) || name.startsWith('.')) throw Error('Invalid upload key')
  return path.join(root, section, name)
}

function changes(doc, rows, rollback, origin) {
  const set = {}, unset = {}, guard = { _id: doc._id }
  function change(key, old, value) {
    guard[key] = old === undefined ? { $exists: false } : old
    if (value === undefined) unset[key] = ''
    else set[key] = value
  }
  function walk(value, key) {
    if (typeof value === 'string') {
      let result = value
      for (const row of rows) {
        const from = rollback ? row.target : row._id
        if (!result.includes(from)) continue
        const to = rollback ? row._id : row.target
        const prefix = origin ? '(?:' + escape(origin) + ')?' : ''
        const pattern = new RegExp('(^|[\\s"\\x27(=,>])(' + prefix + ')' + escape(from) + '(?=$|[?#\\s"\\x27),<>])', 'g')
        result = result.replace(pattern, (_, boundary, host) => boundary + host + to)
      }
      if (value !== result) change(key, value, result)
    } else if (value && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)) {
      for (const [field, child] of Object.entries(value)) {
        if (field.startsWith('$') || field.includes('.') || field === '_id') continue
        walk(child, key ? key + '.' + field : field)
      }
    }
  }
  walk(doc, '')
  for (const row of rows) {
    if (!row.media || doc.url !== (rollback ? row.target : row._id) || String(doc._id) !== String(row.media._id)) continue
    const next = rollback ? row.media : {
      filename: path.basename(row.target), size: row.after, mimeType: 'image/webp',
      originalName: path.parse(row.media.originalName || row.media.filename).name + '.webp'
    }
    for (const key of metadata) change(key, doc[key], next[key])
  }
  return Object.keys(set).length ? { guard, update: { $set: set, ...(Object.keys(unset).length && { $unset: unset }) } } : null
}

async function publish(target, data) {
  const temp = path.join(path.dirname(target), '.' + randomUUID())
  try {
    await fs.writeFile(temp, data, { flag: 'wx' })
    try { await fs.link(temp, target) } catch (err) {
      if (err.code !== 'EEXIST' || hash(await fs.readFile(target)) !== hash(data)) throw err
    }
  } finally { await fs.rm(temp, { force: true }) }
}

async function migrate({ db, root, mode, batch = 25, origin = '', log = console.log }) {
  if (!['--dry-run', '--apply', '--rollback'].includes(mode) || !Number.isInteger(batch) || batch < 1 || batch > 200)
    throw Error('Use --dry-run, --apply or --rollback and optional --batch=25')
  if (origin) origin = new URL(origin).origin
  const rollback = mode === '--rollback', dry = mode === '--dry-run'
  const journal = db.collection('webpMigration')
  const media = db.collection(mongoose.model('Media').collection.name)
  const settings = db.collection(mongoose.model('Setting').collection.name)
  if (!dry && !rollback) await journal.createIndex({ target: 1 }, { unique: true })
  const report = { mode, files: 0, before: 0, after: 0, documents: 0, skipped: 0 }
  let rows = []
  async function flush() {
    if (!rows.length) return
    for (const collection of collections(db)) {
      for await (const doc of collection.find({}).batchSize(batch)) {
        const patch = changes(doc, rows, rollback, origin)
        if (!patch) continue
        if (!dry && !(await collection.updateOne(patch.guard, patch.update)).matchedCount)
          throw Error('Concurrent edit, stop writes and retry')
        report.documents++
      }
    }
    if (!dry) await journal.updateMany({ _id: { $in: rows.map(row => row._id) } },
      { $set: { status: rollback ? 'reverted' : 'done' } })
    for (const row of rows) {
      report.before += rollback ? row.after : row.before
      report.after += rollback ? row.before : row.after
      report.files++
    }
    rows = []
    log({ ...report })
  }

  if (rollback) {
    for await (const row of journal.find({ status: { $ne: 'reverted' } })) {
      if (hash(await fs.readFile(localPath(root, row._id))) !== row.sourceHash) throw Error('Original missing or modified: ' + row._id)
      rows.push(row)
      if (rows.length === batch) await flush()
    }
  } else {
    await fs.access(root)
    for (const section of sections) {
      const dir = path.join(root, section)
      const stat = await fs.lstat(dir).catch(err => { if (err.code !== 'ENOENT') throw err })
      if (!stat?.isDirectory()) continue
      for await (const file of await fs.opendir(dir)) {
        if (!file.isFile() || file.name.startsWith('.') || !/\.(jpe?g|png|bmp|gif|avif|tiff?|webp)$/i.test(file.name)) continue
        const url = '/uploads/' + section + '/' + file.name
        const prior = await journal.findOne({ _id: url })
        if (prior?.status === 'done' || await journal.findOne({ target: url })) continue
        if (/^(favicon|apple-touch-icon|icon-\d+)/i.test(file.name) || await settings.findOne({ favicon: new RegExp(escape(url) + '([?#]|$)') })) continue
        const source = localPath(root, url)
        let input, output
        if ((await fs.stat(source)).size <= 10485760) {
          input = await fs.readFile(source)
          try { output = await optimize(input, section, undefined, { format: 'webp' }) }
          catch (err) { log({ url, error: err.message }) }
        }
        if (!output || output.data === input) {
          if (prior?.status === 'pending') throw Error('Cannot resume ' + url)
          report.skipped++
          log({ skipped: url })
          continue
        }
        const target = prior?.target || '/uploads/' + section + '/' + randomUUID() + '.webp'
        const row = { _id: url, target, status: 'pending', before: input.length, after: output.data.length,
          sourceHash: hash(input), outputHash: hash(output.data),
          media: await media.findOne({ url }, { projection: { filename: 1, originalName: 1, mimeType: 1, size: 1 } }) }
        if (prior && (prior.sourceHash !== row.sourceHash || prior.outputHash !== row.outputHash)) throw Error('Image or settings changed: ' + url)
        if (!dry) {
          if (!prior) await journal.insertOne(row)
          else if (prior.status === 'reverted') await journal.replaceOne({ _id: url }, row)
          await publish(localPath(root, target), output.data)
        }
        rows.push(prior?.status === 'pending' ? prior : row)
        log({ url, target, before: row.before, after: row.after })
        if (rows.length === batch) await flush()
      }
    }
  }
  await flush()
  report.savedPercent = report.before ? +((1 - report.after / report.before) * 100).toFixed(2) : 0
  return report
}

async function main() {
  const [mode, size, ...extra] = process.argv.slice(2)
  if (!['--dry-run', '--apply', '--rollback'].includes(mode) || extra.length || (size && !/^--batch=\d+$/.test(size))) throw Error('Specify a mode and optional --batch=N')
  require('dotenv').config({ quiet: true })
  mongoose.set('autoCreate', false)
  mongoose.set('autoIndex', false)
  for (const file of await fs.readdir(path.join(__dirname, '../models'))) if (file.endsWith('.js')) require('../models/' + file)
  require('../admin-actions')
  await mongoose.connect(require('../mongo-url')())
  try {
    console.log(await migrate({ db: mongoose.connection.db, root: require('../upload-storage').root, mode,
      batch: size ? Number(size.slice(8)) : 25, origin: process.env.SITE_URL }))
  } finally { await mongoose.disconnect() }
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exitCode = 1 })
module.exports = { migrate, changes }
