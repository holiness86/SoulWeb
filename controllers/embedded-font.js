// PDF and offline documents cannot rely on relative asset URLs.
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '../public/assets/css')
const brand = fs.readFileSync(path.join(root, 'brand.css'), 'utf8')

module.exports = brand.replace(/url\("(Fonts\/[^"]+\.woff2)"\) format\("woff2"\)[^;]*;/g, (_, file) => {
  const data = fs.readFileSync(path.join(root, decodeURIComponent(file))).toString('base64')
  return 'url("data:font/woff2;base64,' + data + '") format("woff2");'
})
