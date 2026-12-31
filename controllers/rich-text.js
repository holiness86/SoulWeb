const sanitize = require('sanitize-html')
const validUrl = value => /^\/uploads\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/i.test(value || '')
const validPoster = value => /^\/uploads\/(?:media|blog|portfolio|banners)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:webp|jpe?g|png|gif|avif)$/i.test(value || '')
const options = {
  allowedTags: sanitize.defaults.allowedTags.concat('img', 's', 'u'),
  allowedSchemes: ['https', 'http', 'mailto'],
  allowedAttributes: {
    ...sanitize.defaults.allowedAttributes,
    '*': ['dir', 'class']
  },
  allowedClasses: { '*': ['ql-align-*', 'ql-direction-rtl', 'ql-indent-*', 'ql-size-*'] }
}
const publicOptions = {
  ...options,
  allowedAttributes: {...options.allowedAttributes,img:[...sanitize.defaults.allowedAttributes.img,'decoding']},
  transformTags: {img:(tagName,attribs)=>({tagName,attribs:{...attribs,loading:'lazy',decoding:'async',alt:attribs.alt||''}})}
}
// Blog only. No external video sources, iframe embeds, autoplay, or event handlers.
module.exports = (value, publicView=false, allowVideo=false, cover=null) => {
  const base = publicView ? publicOptions : options
  if (!allowVideo) return sanitize(String(value || ''), base)
  return sanitize(String(value || ''), {
    ...base,
    allowedTags: [...base.allowedTags, 'video'],
    allowedAttributes: {...base.allowedAttributes,video:['src','poster','controls','playsinline','preload','aria-label','class']},
    allowedClasses: {...base.allowedClasses,video:['ql-blog-video']},
    exclusiveFilter: frame => frame.tag === 'video' && !validUrl(frame.attribs.src),
    transformTags: {...base.transformTags,video:(tagName,attribs)=>({
      tagName, attribs:{src:validUrl(attribs.src) ? attribs.src : '',
        ...(validPoster(attribs.poster) ? {poster:attribs.poster} : publicView && validPoster(cover) ? {poster:cover} : {}),
        controls:'controls',playsinline:'playsinline',preload:'none',
        'aria-label':String(attribs['aria-label'] || 'ویدیوی مقاله').slice(0,200), class:'ql-blog-video'}
    })}
  })
}
