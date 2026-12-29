const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const sharp=require('sharp')
const ejs=require('ejs')
const root=path.join(__dirname,'..')
test('all supplied black-matted signature artwork is represented by genuinely transparent, locally served PNG assets',async()=>{
  const dir=path.join(root,'public/assets/images/brand-textures')
  const files=fs.readdirSync(dir)
  assert.equal(files.length,12)
  let bytes=0
  for(const name of files){
    assert.match(name,/^[a-z0-9-]+\.png$/)
    const file=path.join(dir,name)
    const image=sharp(file)
    const meta=await image.metadata()
    const stats=await image.stats()
    assert.equal(meta.format,'png')
    assert.equal(meta.hasAlpha,true)
    assert.equal(stats.channels.at(-1).min,0)
    assert.ok(stats.channels.at(-1).max>10)
    assert.ok(meta.width<=1000&&meta.height<=1000)
    bytes+=fs.statSync(file).size
  }
  assert.ok(bytes<1.3*1024*1024)
})
test('brand texture stylesheet is public only and all referenced textures exist',async()=>{
  const source=fs.readFileSync(path.join(root,'public/assets/css/brand-textures.css'),'utf8')
  for(const match of source.matchAll(/url\('([^']+\.png)'\)/g)) {
    assert.ok(fs.existsSync(path.join(root,'public',match[1])),match[1])
  }
  const html=await ejs.renderFile(path.join(root,'views/index.ejs'),{siteSetting:null,portfolio:[],packages:[]})
  assert.match(html,/brand-textures\.css\?v=/)
  assert.match(html,/data-sw-route="\/"/)
  const admin=fs.readFileSync(path.join(root,'views/admin/partials/_head.ejs'),'utf8')
  assert.doesNotMatch(admin,/brand-textures/)
})
