const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const multer = require('multer')
const uploadStorage = require('./upload-storage')

const maxMiB = 20
const validUrl = value => /^\/uploads\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/i.test(value || '')
function invalid() { return Object.assign(new Error('فایل ویدیو معتبر نیست. فایل MP4 استاندارد انتخاب کنید.'), { videoError: true }) }

// Check ISO-BMFF structure without decoding untrusted video or loading it all into memory.
async function validateMp4(file) {
  const descriptor = await fs.open(file, 'r')
  try {
    const { size } = await descriptor.stat()
    if (size < 32 || size > maxMiB * 1024 * 1024) throw invalid()
    let pos = 0, ftyp = false, moov = false, mdat = false, boxes = 0
    const head = Buffer.alloc(16)
    while (pos < size) {
      if (++boxes > 10000 || size - pos < 8) throw invalid()
      if ((await descriptor.read(head, 0, 8, pos)).bytesRead !== 8) throw invalid()
      const type = head.toString('ascii', 4, 8)
      let length = head.readUInt32BE(0), header = 8
      if (length === 1) {
        if (size - pos < 16 || (await descriptor.read(head, 8, 8, pos + 8)).bytesRead !== 8) throw invalid()
        const actual = head.readBigUInt64BE(8)
        if (actual > BigInt(size)) throw invalid()
        length = Number(actual); header = 16
      } else if (length === 0) length = size - pos
      if (length < header || length > size - pos) throw invalid()
      if (pos === 0) {
        if (type !== 'ftyp' || length < header + 8 || length > 4096) throw invalid()
        const brand = Buffer.alloc(4)
        if ((await descriptor.read(brand, 0, 4, pos + header)).bytesRead !== 4 ||
            !/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash|cmf[cs])$/.test(brand.toString('ascii'))) throw invalid()
        ftyp = true
      }
      if (type === 'moov' && length > header) moov = true
      if (type === 'mdat' && length > header) mdat = true
      pos += length
    }
    if (!ftyp || !moov || !mdat || pos !== size) throw invalid()
  } finally { await descriptor.close() }
}

// Stage uploads in a dot-directory (not publicly served) and publish only verified files.
const videoParser = multer({
  storage: multer.diskStorage({
    destination(req, file, done) {
      const dir = uploadStorage.directory('.video-tmp')
      fs.mkdir(dir, { recursive: true }).then(() => done(null, dir), done)
    },
    filename(req, file, done) { done(null, randomUUID() + '.part') }
  }),
  defParamCharset: 'utf8',
  limits: { fields: 8, files: 1, fieldSize: 4096, fileSize: maxMiB * 1024 * 1024 },
  fileFilter(req, file, done) {
    done(null, file.mimetype === 'video/mp4' && /\.mp4$/i.test(file.originalname))
  }
}).single('file')

async function finalizeVideo(file) {
  const staged = file.path
  try {
    await validateMp4(staged)
    const directory = uploadStorage.directory('media')
    await fs.mkdir(directory, { recursive: true })
    const filename = path.basename(file.filename, '.part') + '.mp4'
    const target = path.join(directory, filename)
    await fs.rename(staged, target)
    Object.assign(file, { path: target, destination: directory, filename, mimetype: 'video/mp4' })
  } catch (error) {
    await fs.rm(staged, { force: true }).catch(() => {})
    throw error
  }
}

module.exports = { maxMiB, validUrl, validateMp4, videoParser, finalizeVideo }
