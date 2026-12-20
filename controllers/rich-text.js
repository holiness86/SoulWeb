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
module.exports = value => sanitize(String(value || ''), options)
