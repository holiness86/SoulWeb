const fs = require('node:fs/promises')
const path = require('node:path')
const images = require('./image-service')
const multer = require('multer')
const mime = require('mime-types')
const Media = require('./models/media.model')
const uploadStorage = require('./upload-storage')
const videos = require('./video-service')

const mediaTypes = images.raster + ',image/svg+xml'
const profiles = {
  media: { accept: mediaTypes, maxMiB: 8 },
  team: { accept: mediaTypes, maxMiB: 8 },
  blog: { accept: mediaTypes, maxMiB: 10 },
  catalog: { accept: images.raster, maxMiB: 5 },
  banners: { accept: images.raster, maxMiB: 5 },
  portfolio: { accept: mediaTypes, maxMiB: 5 },
  editor: { accept: images.raster + ',image/x-icon,image/vnd.microsoft.icon', maxMiB: 8 },
  blogVideo: { accept: 'video/mp4', maxMiB: videos.maxMiB }
}

const parsers = Object.fromEntries(Object.entries(profiles).map(([field, policy]) => {
  if (field === 'blogVideo') return [field, videos.videoParser]
  const parse = multer({
    storage: images.storage(uploadStorage.directory('media'), field, policy.maxMiB),
    defParamCharset: 'utf8',
    limits: { fields: 8, files: 1, fieldSize: 4096, fileSize: policy.maxMiB * 1024 * 1024 },
    fileFilter: (req, file, done) => done(null, policy.accept.split(',').includes(file.mimetype))
  }).single('file')
  return [field, parse]
}))

function parseUpload(req, res, next) {
  const field = req.query.field ?? 'media'
  if (typeof field !== 'string' || !Object.hasOwn(profiles, field)) {
    return res.status(400).json({ message: 'فیلد تصویر نامعتبر است.' })
  }
  parsers[field](req, res, async err => {
    const video = field === 'blogVideo'
    if (err) return res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE'
      ? 'حجم فایل باید کمتر از ' + profiles[field].maxMiB.toLocaleString('fa-IR') + ' مگابایت باشد.'
      : 'فایل بارگذاری نشد.' })
    if (video && req.file) {
      try { await videos.finalizeVideo(req.file) }
      catch (error) {
        if (error.videoError) return res.status(400).json({ message: error.message })
        return next(error)
      }
    }
    return next()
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
      if (/^[a-f0-9-]{36}\./i.test(entry.name)) continue // Managed covers have their own lifecycle.
      if (!entry.isFile() || !mimeType || !mimeType.startsWith('image/')) continue
      const url = '/uploads/' + section + '/' + entry.name
      if (await Media.db.db.collection('webpMigration').findOne({ _id: url, status: { $ne: 'reverted' } })) continue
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
