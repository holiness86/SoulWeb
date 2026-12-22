// PDF pages and the offline document have no reliable network base URL.
const fs = require('node:fs')
const path = require('node:path')
const font = fs.readFileSync(path.join(__dirname, '../public/assets/css/Fonts/YekanBakh-VF.woff2'))
module.exports = `@font-face {
  font-family: YekanBakh;
  src: url("data:font/woff2;base64,${font.toString('base64')}") format("woff2"),
       url("/assets/css/Fonts/YekanBakh-VF.woff") format("woff"),
       url("/assets/css/Fonts/YekanBakh-VF.ttf") format("truetype");
  font-style: normal;
  font-weight: 1 1000;
  font-display: swap;
}`
