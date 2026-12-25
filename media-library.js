const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const multer = require('multer')
const mime = require('mime-types')
const Media = require('./models/media.model')
const uploadStorage = require('./upload-storage')

const mediaTypes = 'image/jpeg,image/png,image/webp,image/gif,image/svg+xml'
const profiles = {
  media: { accept: mediaTypes, maxMiB: 8 },
  blog: { accept: 'image/*', maxMiB: 10 },
  catalog: { accept: 'image/jpeg,image/png,image/webp,image/gif', maxMiB: 5 },
  portfolio: { accept: 'image/*', maxMiB: 5 },
  editor: { accept: 'image/png,image/gif,image/jpeg,image/bmp,image/x-icon', maxMiB: 8 }
}

const storage = multer.diskStorage({
  destination: (req, file, done) => {
    const dir = uploadStorage.directory('media')
    fs.mkdir(dir, { recursive: true }).then(() => done(null, dir), done)
  },
  filename: (req, file, done) => done(null, randomUUID() + '.' + (mime.extension(file.mimetype) || 'img'))
})
const parsers = Object.fromEntries(Object.entries(profiles).map(([field, policy]) => {
  const parse = multer({
    storage,
    defParamCharset: 'utf8',
    limits: { fileSize: policy.maxMiB * 1024 * 1024 },
    fileFilter: (req, file, done) => done(null, policy.accept === 'image/*'
      ? file.mimetype.startsWith('image/') : policy.accept.split(',').includes(file.mimetype))
  }).single('file')
  return [field, parse]
}))

function parseUpload(req, res, next) {
  const field = req.query.field ?? 'media'
  if (typeof field !== 'string' || !Object.hasOwn(profiles, field)) {
    return res.status(400).json({ message: 'فیلد تصویر نامعتبر است.' })
  }
  parsers[field](req, res, err => {
    if (!err) return next()
    res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE'
      ? 'حجم تصویر باید کمتر از ' + profiles[field].maxMiB.toLocaleString('fa-IR') + ' مگابایت باشد.'
      : 'تصویر بارگذاری نشد.' })
  })
}

// Older cover uploads have a public URL but no Media document. Keep their URL and file intact.
async function indexLegacyCovers() {
  for (const section of ['blog', 'portfolio']) {
    const directory = uploadStorage.directory(section)
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(err => {
      if (err.code === 'ENOENT') return []
      throw err
    })
    for (const entry of entries) {
      const mimeType = mime.lookup(entry.name)
      if (!entry.isFile() || !mimeType || !mimeType.startsWith('image/')) continue
      const url = '/uploads/' + section + '/' + entry.name
      const stat = await fs.stat(path.join(directory, entry.name))
      try {
        await Media.updateOne({ url }, { $setOnInsert: { url, filename: entry.name, originalName: entry.name,
          mimeType, size: stat.size, createdAt: stat.mtime, updatedAt: stat.mtime } }, { upsert: true, timestamps: false })
      } catch (err) {
        if (err.code !== 11000) throw err
      }
    }
  }
}

module.exports = { profiles, parseUpload, indexLegacyCovers }
