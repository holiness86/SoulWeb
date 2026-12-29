const {test} = require('node:test')
const assert = require('node:assert/strict')
const ejs = require('ejs')
const path = require('node:path')
const {brandDefaults, presentSettings, presentService} = require('../controllers/brand-copy')
const render = (name, data) => ejs.renderFile(path.join(__dirname,'..','views',name+'.ejs'), data)

test('the copy adapter upgrades exact built-in wording while preserving independently authored content', () => {
  const existing = {
    footerText: 'سُل وب؛ آژانس دیجیتال طراحی، توسعه و محتوا با تمرکز بر تجربه کاربری و اهداف کسب و کار.',
    aboutIntro: 'متن اختصاصی مدیر محتوا',
    aboutText: 'سُل وب از شناخت اهداف کسب و کار و نیاز مخاطبان شروع می کند. طراحی، توسعه و محتوا را متناسب با هویت هر برند پیش می بریم تا تجربه ای روشن، قابل اعتماد و کاربردی شکل بگیرد. کیفیت اجرا، عملکرد و مدیریت آسان محتوا برای ما به اندازه ظاهر سایت اهمیت دارد.',
    seo: {metaTitle:'عنوان اختصاصی',metaDescription:'توضیح اختصاصی'}
  }
  const before = JSON.parse(JSON.stringify(existing))
  const presented = presentSettings(existing)
  assert.equal(presented.footerText,brandDefaults.footerText)
  assert.equal(presented.aboutText,brandDefaults.aboutText)
  assert.equal(presented.aboutIntro,existing.aboutIntro)
  assert.deepEqual(presented.seo,existing.seo)
  assert.deepEqual(existing,before)
  assert.deepEqual(presentSettings(presented),presented)
  const custom = {slug:'website',title:'عنوان اختصاصی',summary:'متن دست نویس خدمت',description:'شرح اختصاصی خدمت'}
  assert.deepEqual(presentService(custom),custom)
  const legacy = {legacyKey:'website',summary:'وب سایتی متناسب با هویت برند شما؛ با مسیر روشن معرفی خدمات، ارتباط با مشتری و مدیریت محتوا.',description:custom.description}
  const upgraded = presentService(legacy)
  assert.notEqual(upgraded.summary,legacy.summary)
  assert.match(upgraded.summary,/مسیر ارتباط مشتری/)
  assert.equal(upgraded.description,legacy.description)
  assert.deepEqual(presentService(upgraded),upgraded)
})

test('public hero explains business value and no longer uses generic technical feature badges', async () => {
  const html = await render('index',{siteSetting:{},services:[],portfolio:[],packages:[],reviews:[]})
  const hero = html.match(/<section class="hero home-container"[\s\S]*?<\/section>/)?.[0] || ''
  assert.match(hero,/طراحی شده برای رشد کسب و کار/)
  assert.match(hero,/شناخت مخاطبان/)
  assert.match(hero,/تجربه هدفمند/)
  assert.match(hero,/هویت متمایز/)
  assert.doesNotMatch(hero,/پنل مدیریت|طراحی واکنش گرا|\u200c/)
  assert.match(hero,/href="\/contact\?landing=home#consult"/)
  assert.match(hero,/href="#portfolio"/)
})
