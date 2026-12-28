const test = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const { optimize } = require('../image-service')

function create(width, height) {
  return sharp({ create: { width, height, channels: 4, background: '#ff001180' } })
}

test('real WebP, aspect ratio, transparency, no upscaling or repeated encoding', async () => {
  const { data, mime, ext } = await optimize(await create(2400, 300).png().toBuffer())
  assert.equal(mime, 'image/webp')
  assert.equal(ext, 'webp')
  const meta = await sharp(data).metadata()
  assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 1920, 240])
  assert.equal((await sharp(data).raw().toBuffer())[3], 128)
  assert.equal((await optimize(data)).data, data)
  const small = await optimize(await create(20, 10).jpeg().toBuffer())
  assert.equal((await sharp(small.data).metadata()).width, 20)
  const custom = await optimize(data, 'blog', 'image/webp', { width: 400, quality: 80 })
  assert.equal((await sharp(custom.data).metadata()).width, 400)
})

test('orientation is applied before resizing and EXIF is removed', async () => {
  const input = await create(10, 30).withMetadata({ orientation: 6 }).jpeg().toBuffer()
  const meta = await sharp((await optimize(input)).data).metadata()
  assert.deepEqual([meta.width, meta.height, meta.exif], [30, 10, undefined])
})

test('BMP row padding and invalid offsets', async () => {
  const input = Buffer.alloc(58)
  input.write('BM')
  for (const [offset, value] of [[2,58],[10,54],[14,40],[18,1],[22,1],[26,1],[28,24],[56,255]]) input.writeUInt16LE(value, offset)
  const { data } = await optimize(input, 'editor', 'image/bmp')
  assert.ok((await sharp(data).raw().toBuffer())[0] > 240)
  input.writeUInt32LE(800, 10)
  await assert.rejects(optimize(input))
})

test('animated GIF and WebP retain their frames, static GIF is converted', async () => {
  const pixels = Buffer.from([255,0,0,0,255,0])
  for (const format of ['gif', 'webp']) {
    const input = await sharp(pixels, { raw: { width: 1, height: 2, pageHeight: 1, channels: 3 } })
      .toFormat(format, { delay: [100, 200], loop: 2 }).toBuffer()
    assert.equal((await sharp(input).metadata()).pages, 2)
    assert.equal((await optimize(input)).data, input)
  }
  assert.equal((await optimize(await create(4,4).gif().toBuffer())).ext, 'webp')
})

test('rejects invalid bytes, spoofed MIME, oversized input and unsafe SVG', async () => {
  const png = await create(4,4).png().toBuffer()
  for (const bad of [png.subarray(0, 40), Buffer.alloc(10485761), Buffer.from('<script>'), await create(12001,1).png().toBuffer()])
    await assert.rejects(optimize(bad))
  await assert.rejects(optimize(png, 'media', 'image/jpeg'))
  const svg = child => optimize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">' + child + '</svg>'), 'media', 'image/svg+xml')
  assert.equal((await svg('<path d="M1 2"/>')).ext, 'svg')
  for (const bad of ['<script/>', '<g onload="x"/>', '<use href="https://example.org"/>', '<g>']) await assert.rejects(svg(bad))
})

test('AVIF, TIFF and editor ICO format exceptions', async () => {
  for (const format of ['avif', 'tiff']) {
    const input = await create(10,8).toFormat(format).toBuffer()
    assert.equal((await optimize(input, 'media', 'image/' + format)).ext, 'webp')
  }
  const png = await create(16,16).png().toBuffer()
  const header = Buffer.alloc(22)
  header.writeUInt16LE(1,2)
  header.writeUInt16LE(1,4)
  header[6] = header[7] = 16
  header.writeUInt32LE(png.length,14)
  header.writeUInt32LE(22,18)
  const ico = Buffer.concat([header, png])
  assert.equal((await optimize(ico, 'editor', 'image/x-icon')).data, ico)
  await assert.rejects(optimize(ico.subarray(0,40), 'editor', 'image/x-icon'))
})
