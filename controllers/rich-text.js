const sanitize = require('sanitize-html')
const options = {
  allowedTags: sanitize.defaults.allowedTags.concat('img', 's', 'u'),
  allowedSchemes: ['https', 'http', 'mailto'],
  allowedAttributes: {
    ...sanitize.defaults.allowedAttributes,
    '*': ['dir', 'class']
  },
  allowedClasses: { '*': ['ql-align-*', 'ql-direction-rtl', 'ql-indent-*', 'ql-size-*'] }
}
// Presentation only: the admin editor and saving routes still use the original sanitizer.
const publicOptions = {
  ...options,
  allowedAttributes: {...options.allowedAttributes,img:[...sanitize.defaults.allowedAttributes.img,'decoding']},
  transformTags: {img:(tagName,attribs)=>({tagName,attribs:{...attribs,loading:'lazy',decoding:'async',alt:attribs.alt||''}})}
}
module.exports = (value, publicView=false) => sanitize(String(value || ''), publicView ? publicOptions : options)
