const Media = require('../models/media.model')

function normalize(value) {
  return value.normalize('NFC').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
}

async function address(Model, item, input, title) {
  if (input != null && typeof input !== 'string') return null
  const explicit = input?.trim()
  if (explicit && explicit !== item?.slug && /[/?#%\\]/.test(explicit)) return null
  const existing = !explicit || explicit === item?.slug
  const slug = existing ? item?.slug || normalize(title).slice(0, 100).replace(/-$/, '') : normalize(explicit)
  if (!slug || (slug !== item?.slug && slug.length > 120)) return null
  const aliases = new Set(item?.aliases || [])
  if (item?.slug) aliases.add(item.slug)
  aliases.delete(slug)
  const filter = { $or: [{ slug }, { aliases: slug }] }
  if (item?._id) filter._id = { $ne: item._id }
  if (await Model.exists(filter)) return null
  return { slug, aliases: [...aliases] }
}

async function cover(body, current) {
  const { coverImage = '', coverImageAlt = current?.coverImageAlt || '' } = body
  if (typeof coverImage !== 'string' || typeof coverImageAlt !== 'string' || coverImageAlt.length > 200) return null
  if (coverImage && (!coverImage.startsWith('/uploads/') || !await Media.exists({ url: coverImage, size: { $lt: 5 * 1024 * 1024 }, mimeType: /^image\/(jpeg|png|gif|webp)$/ }))) return null
  const image = coverImage || (body.removeCoverImage === '1' ? '' : current?.coverImage || '')
  return { coverImage: image, coverImageAlt: image ? coverImageAlt.trim() : '' }
}

module.exports = { normalize, address, cover }
