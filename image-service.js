const sharp = require('sharp')
const { SaxesParser } = require('saxes')
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { buffer } = require('node:stream/consumers')

// Per-profile entries below can override any default. Supported output formats are webp and png.
const defaults = { width: 1920, quality: 82, format: 'webp' }
const profiles = { media: {}, blog: {}, portfolio: {}, catalog: {}, editor: {}, banners: {}, team: {} }
const raster = 'image/jpeg,image/png,image/webp,image/gif,image/bmp,image/x-ms-bmp,image/avif,image/tiff'
const limits = { limitInputPixels: 24000000, failOn: 'warning' }
function check(ok) {
  if (!ok) throw new Error('Invalid or unsupported image')
}
function dimensions(width, height, pages = 1) {
  check(width > 0 && height > 0 && width <= 12000 && height <= 12000 &&
    pages <= 200 && width * height * pages <= limits.limitInputPixels)
}

// Decode uncompressed Windows BMP rows. Validate all offsets before allocating.
function bitmap(data) {
  const offset = data.readUInt32LE(10), header = data.readUInt32LE(14)
  const width = data.readInt32LE(18), signed = data.readInt32LE(22), height = Math.abs(signed)
  const bits = data.readUInt16LE(28), stride = Math.ceil(width * bits / 32) * 4
  dimensions(width, height)
  check(header >= 40 && offset >= 14 + header && data.readUInt16LE(26) === 1 &&
    [1, 4, 8, 24, 32].includes(bits) && data.readUInt32LE(30) === 0 && offset + stride * height <= data.length)
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0, i = 0; y < height; y++) {
    const row = offset + stride * (signed < 0 ? y : height - y - 1)
    for (let x = 0; x < width; x++) {
      let p = row + x * (bits / 8)
      if (bits <= 8) {
        const index = (data[Math.floor(p)] >> (8 - bits - (x * bits % 8))) & ((1 << bits) - 1)
        p = 14 + header + 4 * index
        check(p + 4 <= offset)
      }
      pixels[i++] = data[p + 2]
      pixels[i++] = data[p + 1]
      pixels[i++] = data[p]
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
}

function validateSvg(data) {
  check(data.length <= 1024 * 1024)
  const xml = new SaxesParser({ xmlns: true })
  const reject = () => check(false)
  for (const event of ['doctype', 'processinginstruction', 'error']) xml.on(event, reject)
  let depth = 0, nodes = 0
  xml.on('opentag', tag => {
    check(++nodes <= 10000 && ++depth <= 64 && tag.uri === 'http://www.w3.org/2000/svg')
    check(depth === 1 ? tag.local === 'svg' :
      /^(svg|defs|g|path|rect|line|polygon|polyline|ellipse|circle|text|tspan|title|desc|clipPath|mask|linearGradient|radialGradient|stop|symbol|use|pattern|marker)$/.test(tag.local))
    for (const { local, value } of Object.values(tag.attributes)) {
      check(!/^(on|base$|src$)/i.test(local) && !/javascript:|@import|\\|\/\*|url\s*\(\s*[^#]/i.test(value))
      if (local === 'href') check(/^#[\w.-]+$/.test(value))
    }
  })
  xml.on('closetag', () => depth--)
  xml.write(new TextDecoder('utf8', { fatal: true }).decode(data)).close()
}

// ICO can contain multiple resolutions. Preserve the container after checking every entry.
async function validateIcon(data) {
  const count = data.readUInt16LE(4)
  check(data.readUInt32LE(0) === 65536 && count > 0 && count <= 32)
  for (let i = 0; i < count; i++) {
    const index = 6 + 16 * i, width = data[index] || 256, height = data[index + 1] || 256
    const length = data.readUInt32LE(index + 8), offset = data.readUInt32LE(index + 12)
    check(offset >= 6 + count * 16 && offset + length <= data.length)
    const frame = data.subarray(offset, offset + length)
    if (frame.readUInt32BE(0) === 0x89504e47) {
      const png = sharp(frame, { ...limits, limitInputPixels: 65536 })
      const meta = await png.metadata()
      check(meta.format === 'png' && meta.width === width && meta.height === height)
      await png.raw().toBuffer()
    } else {
      const bits = frame.readUInt16LE(14)
      check(frame.readUInt32LE(0) === 40 && frame.readUInt32LE(4) === width &&
        frame.readUInt32LE(8) === height * 2 && frame.readUInt16LE(12) === 1 &&
        [1, 4, 8, 24, 32].includes(bits) && frame.readUInt32LE(16) === 0 &&
        length >= 40 + (bits <= 8 ? 4 * (1 << bits) : 0) + height * 4 * Math.ceil(width * bits / 32))
    }
  }
}

async function optimize(data, profile = 'media', mime, overrides = {}) {
  check(Buffer.isBuffer(data) && data.length > 0 && data.length <= 10 * 1024 * 1024)
  const { width, quality, format } = { ...defaults, ...profiles[profile], ...overrides }
  check(['webp', 'png'].includes(format) && Number.isInteger(width) && width > 0 && width <= 12000)
  if (mime === 'image/svg+xml') {
    validateSvg(data)
    return { data, ext: 'svg', mime }
  }
  if (mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon') {
    await validateIcon(data)
    return { data, ext: 'ico', mime: 'image/vnd.microsoft.icon' }
  }
  const bmp = data.toString('latin1', 0, 2) === 'BM'
  if (bmp) check(!mime || ['image/bmp', 'image/x-ms-bmp'].includes(mime))
  else check(/^(RIFF|GIF8|\x89PNG|\xff\xd8\xff|II\x2a\x00|MM\x00\x2a|....ftypavi[fs])/s.test(data.toString('latin1', 0, 12)))
  const image = bmp ? bitmap(data) : sharp(data, limits)
  if (!bmp) {
    const meta = await image.metadata()
    const type = meta.format === 'heif' && meta.compression === 'av1' ? 'avif' : meta.format
    check(['jpeg', 'png', 'gif', 'webp', 'tiff', 'avif'].includes(type) && (!mime || mime === 'image/' + type))
    dimensions(meta.width, meta.height, meta.pages)
    let animated = meta.pages > 1
    if (type === 'png') {
      for (let i = 8; i + 12 <= data.length; i += 12 + data.readUInt32BE(i)) {
        const chunk = data.toString('latin1', i + 4, i + 8)
        if (chunk === 'IDAT') break
        if (chunk === 'acTL') {
          dimensions(meta.width, meta.height, data.readUInt32BE(i + 8))
          animated = true
        }
      }
    }
    const ready = type === format && meta.width <= width && !meta.exif && !meta.xmp && !meta.iptc && !meta.icc
    if (animated || ready) {
      check(!animated || ['webp', 'gif', 'png'].includes(type))
      await sharp(data, { ...limits, animated: true }).timeout({ seconds: 10 }).raw().toBuffer()
      return { data, ext: type, mime: 'image/' + type }
    }
  }
  const result = await image.autoOrient().resize({ width, withoutEnlargement: true })
    .toFormat(format, format === 'webp' ? { quality } : {}).timeout({ seconds: 10 }).toBuffer()
  return { data: result, ext: format, mime: 'image/' + format }
}

// Backpressure starts before reading each stream, including multi-file requests.
let active = 0
const waiting = []
async function processFile(file, destination, profile, maxBytes) {
  if (active >= 2) {
    check(waiting.length < 20)
    await new Promise(resolve => waiting.push(resolve))
  } else active++
  try {
    const input = await buffer(file.stream)
    check(!file.stream.truncated && input.length <= maxBytes)
    const { data, ext, mime } = await optimize(input, profile, file.mimetype)
    check(data.length < maxBytes)
    const filename = randomUUID() + '.' + ext
    const target = path.join(destination, filename)
    await fs.mkdir(destination, { recursive: true })
    const handle = await fs.open(target, 'wx')
    try {
      try { await handle.writeFile(data) } finally { await handle.close() }
    } catch (error) {
      await fs.rm(target, { force: true })
      throw error
    }
    const originalname = (path.parse(file.originalname).name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 240) || 'image') + '.' + ext
    return { destination, filename, path: target, originalname, mimetype: mime, size: data.length }
  } finally {
    if (waiting.length) waiting.shift()()
    else active--
  }
}

function storage(destination, profile, maxMiB) {
  return {
    _handleFile(req, file, done) {
      processFile(file, destination, profile, maxMiB * 1024 * 1024).then(async info => {
        if (req.aborted) await fs.rm(info.path, { force: true })
        return info
      }).then(info => done(null, info), done)
    },
    _removeFile(req, file, done) {
      if (!file.path) return done()
      fs.rm(file.path, { force: true }).then(() => done(), done)
    }
  }
}

module.exports = { optimize, storage, defaults, profiles, raster }
