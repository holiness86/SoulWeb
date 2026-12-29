const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const {once}=require('node:events')
const ejs=require('ejs')
const express=require('express')
const root=path.resolve(__dirname,'..')
const common={siteSetting:{},services:[],portfolio:[],packages:[],reviews:[],posts:[],post:null}
const render=(view,extra={})=>ejs.renderFile(path.join(root,'views',view+'.ejs'),{...common,...extra})
const instagram=html=>html.match(/<a class="home-button home-button--primary instagram-link"[^>]+href="([^"]+)"/)?.[1]

test('home CTA uses the real brand profile and does not embed third-party content',async()=>{
  const html=await render('index')
  assert.equal(instagram(html),'https://www.instagram.com/soulweb_ir/')
  assert.match(html,/@soulweb_ir/)
  assert.equal((html.match(/id="instagram-title"/g)||[]).length,1)
  assert.match(html,/aria-labelledby="instagram-title"/)
  assert.doesNotMatch(html,/<iframe[^>]*instagram/)
  assert.match(html,/\/assets\/css\/public-shapes\.css/)
})

test('valid CMS Instagram profiles are retained, malformed or unrelated URLs use the known profile',async()=>{
  const siteSetting=instagram=>({socialLinks:{instagram}})
  const configured=await render('index',{siteSetting:siteSetting('https://instagram.com/custom.profile/')})
  assert.equal(instagram(configured),'https://instagram.com/custom.profile/')
  assert.match(configured,/@custom\.profile/)
  for(const invalid of ['javascript:alert(1)','https://instagram.com.evil.test/example','https://instagram.com/p/123','https://evil.test/','https://user:pass@instagram.com/test','https://instagram.com/reels/']){
    assert.equal(instagram(await render('index',{siteSetting:siteSetting(invalid)})),'https://www.instagram.com/soulweb_ir/')
  }
})

test('public shape system is shared by archives and contact without introducing a CTA on unrelated pages',async()=>{
  for(const [view,extra] of [['contact',{}],['blog',{post:null,posts:[]}],['portfolio',{projects:[],options:[],category:'',q:'',total:0,page:1,pages:1}]]){
    const html=await render(view,extra)
    assert.match(html,/\/assets\/css\/public-shapes\.css/)
    assert.doesNotMatch(html,/class="instagram-panel"/)
  }
})

test('public shapes keep controls accessible and CTA in view on desktop and mobile', {skip:!process.env.PUBLIC_UI_CHROME},async t=>{
  const app=express()
  app.use('/assets',express.static(path.join(root,'public/assets')))
  const sample={_id:'123456789012345678901234',slug:'example',title:'پروژه نمونه',category:'web',description:'<p>توضیح پروژه</p>'}
  const rows={portfolio:[sample],services:[{_id:'123456789012345678901235',slug:'website',title:'طراحی سایت',summary:'راهکار حرفه ای برای حضور دیجیتال',icon:'window'}],packages:[]}
  app.get('/',async (req,res)=>res.send(await render('index',rows)))
  app.get('/contact',async (req,res)=>res.send(await render('contact',rows)))
  app.get('/portfolio',async (req,res)=>res.send(await render('portfolio',{...rows,projects:[sample],options:[{slug:'web',title:'طراحی وب'}],category:'',q:'',total:1,page:1,pages:1})))
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const browser=await require('puppeteer-core').launch({executablePath:process.env.PUBLIC_UI_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  const base='http://127.0.0.1:'+server.address().port
  for(const width of [1440,390,320]){
    await page.setViewport({width,height:900})
    await page.goto(base+'/',{waitUntil:'networkidle0'})
    const info=await page.$eval('.instagram-link',a=>{
      a.focus(); const rect=a.getBoundingClientRect(),computed=getComputedStyle(a)
      return {href:a.href,width:rect.width,height:rect.height,radius:parseFloat(computed.borderTopLeftRadius),clip:computed.clipPath,active:document.activeElement===a,squircle:getComputedStyle(a).getPropertyValue('corner-shape'),supported:CSS.supports('corner-shape:squircle')}
    })
    assert.equal(info.href,'https://www.instagram.com/soulweb_ir/')
    assert.ok(info.height>=44)
    assert.ok(info.width<=width)
    assert.ok(info.radius>=12)
    assert.equal(info.clip,'none')
    if(info.supported) assert.match(info.squircle,/squircle|superellipse/)
    assert.ok(info.active)
    const panel=await page.$eval('.instagram-panel',e=>({x:e.getBoundingClientRect().x,right:e.getBoundingClientRect().right,cols:getComputedStyle(e).gridTemplateColumns.split(' ').length}))
    assert.ok(panel.x>=0&&panel.right<=width+1)
    assert.equal(panel.cols,width>=768?2:1)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    if(process.env.PUBLIC_UI_SCREENSHOTS){
      await page.$eval('.instagram-panel',e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      await page.screenshot({path:path.join(process.env.PUBLIC_UI_SCREENSHOTS,'instagram-'+width+'.png')})
    }
    await page.goto(base+'/contact',{waitUntil:'networkidle0'})
    const field=await page.$eval('#client-name',input=>{input.focus();const css=getComputedStyle(input);return {active:document.activeElement===input,radius:parseFloat(css.borderTopLeftRadius),overflow:document.documentElement.scrollWidth>innerWidth+1}})
    assert.ok(field.active&&field.radius>=12&&!field.overflow)
    await page.goto(base+'/portfolio',{waitUntil:'networkidle0'})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  }
})
