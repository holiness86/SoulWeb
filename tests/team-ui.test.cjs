const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { once } = require('node:events')
const express = require('express')
const User = require('../models/user.model')
const TeamMember = require('../models/teamMember.model')
const Ticket = require('../models/Ticket.model')
const { accessPages } = require('../middlewares/auth')

const owner = { _id:'0123456789abcdef01234567', name:'مدیر نمونه', email:'owner@example.test', role:'admin', isActive:true, accessVersion:0 }
const member = { _id:'abcdef0123456789abcdef01', name:'عضو نمونه', position:'طراح', published:false, order:2, skills:['CSS'], contacts:[
  {title:'ایمیل', icon:'envelope', value:'member@example.test'},
  {title:'آیکن سفارشی', icon:'alarm', value:'@member'}
] }
const editor = { _id:'abcdef0123456789abcdef02', name:'همکار نمونه', email:'editor@example.test', role:'editor', permissions:{projects:'view'}, isActive:true }
const query = value => ({ select(){return this}, sort(){return this}, lean:async()=>value })

async function fixture(t) {
  t.mock.method(User,'findOne',()=>query(owner))
  t.mock.method(User,'findById',()=>query(owner))
  t.mock.method(User,'find',()=>query([owner, editor]))
  t.mock.method(Ticket,'countDocuments',async()=>0)
  t.mock.method(TeamMember,'findOne',filter=>filter._id ? Promise.resolve(member) : query({order:2}))
  const app = express()
  app.set('view engine','ejs')
  app.set('views',path.join(__dirname,'../views'))
  app.use('/assets',express.static(path.join(__dirname,'../public/assets')))
  app.locals.mediaProfiles = {}
  app.use((req,res,next)=>{
    req.session={user:{id:owner._id,name:owner.name,accessVersion:0}}
    Object.assign(res.locals,{cspNonce:'test',themeColor:'#111',lightThemeColor:'#fff',origin:'https://example.test'})
    next()
  })
  app.use(require('../routes/team'),require('../routes/settings'),require('../middlewares/error'))
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  return 'http://127.0.0.1:'+server.address().port
}

test('actual member and account routes render redesigned controls while retaining form names and saved choices',async t=>{
  const origin=await fixture(t)
  async function get(url) {
    const response=await fetch(origin+url)
    assert.equal(response.status,200,url)
    return response.text()
  }
  const created=await get('/sw-admin/team/new')
  assert.match(created,/name="token" value="[^"]+"/)
  assert.match(created,/data-repeater/)
  assert.match(created,/<select class="sol-select" name="contactIcon\[\]"/)
  assert.match(created,/data-icon-choice="instagram"/)
  assert.doesNotMatch(created,/<input[^>]*name="contactIcon\[\]"/)
  assert.match(created,/name="published" checked/)
  const edited=await get('/sw-admin/team/'+member._id+'/edit')
  assert.match(edited,new RegExp('/sw-admin/team/'+member._id+'/update'))
  assert.match(edited,/value="alarm" selected/)
  assert.match(edited,/value="@member"/)
  assert.match(edited,/name="order" type="number" min="0" step="1" value="2"/)
  assert.doesNotMatch(edited,/name="published" checked/)
  const accounts=await get('/sw-admin/settings?tab=accounts')
  assert.match(accounts,/sw-grant-options/)
  assert.match(accounts,/name="permissions\[projects\]" value="view" checked/)
  assert.match(accounts,/\/assets\/css\/admin-team.css/)
  assert.match(accounts,/\/assets\/js\/team-permissions.js/)
  for(const page of Object.keys(accessPages)) {
    assert.ok(accounts.includes('data-grant="'+page+'"'))
    assert.ok(accounts.includes('name="permissions['+page+']" value="edit"'))
  }
})

// Optional real browser interaction check against the same local route fixtures.
// Set TEAM_UI_CHROME to a Chromium executable path to run.
test('team editor and permission segments work on a mobile viewport', {skip:!process.env.TEAM_UI_CHROME}, async t=>{
  const origin=await fixture(t)
  const puppeteer=require('puppeteer-core')
  const browser=await puppeteer.launch({executablePath:process.env.TEAM_UI_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.setViewport({width:390,height:844})
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  const click = async selector => {
    await page.waitForSelector(selector,{visible:true})
    await page.$eval(selector,element=>element.scrollIntoView({block:'center',behavior:'instant'}))
    await page.waitForFunction(selector=>{
      const element=document.querySelector(selector),r=element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    },{timeout:4000},selector)
    await page.click(selector)
  }
  await page.goto(origin+'/sw-admin/team/'+member._id+'/edit')
  await click('[aria-labelledby="team-contacts"] [data-add]')
  let last='[aria-labelledby="team-contacts"] [data-row]:last-child'
  await page.type(last+' input[name="contactTitle[]"]','تلفن جدید')
  await page.type(last+' input[name="contactValue[]"]','09120000000')
  await click(last+' [data-icon-picker] summary')
  await click(last+' button[data-icon-choice="telephone"]')
  const contacts=await page.evaluate(()=>new FormData(document.querySelector('.sw-team-form')).getAll('contactIcon[]'))
  assert.deepEqual(contacts,['envelope','alarm','telephone'])
  assert.equal(await page.$eval(last+' [data-icon-preview]',i=>i.className),'bi bi-telephone')
  await click(last+' [data-remove]')
  assert.deepEqual(await page.evaluate(()=>new FormData(document.querySelector('.sw-team-form')).getAll('contactIcon[]')),['envelope','alarm'])
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  await page.goto(origin+'/sw-admin/settings?tab=accounts')
  const account='details[data-new-account]'
  await click(account+' summary')
  const form=account+' .account-form'
  await click(form+' [data-level="view"]')
  const view=await page.$eval(form,e=>new FormData(e).get('permissions[projects]'))
  assert.equal(view,'view')
  await click(form+' [data-level="none"]')
  await page.select(form+' select[name="role"]','accountant')
  assert.equal(await page.$eval(form+' [data-grant="finance"] input:checked',e=>e.value),'edit')
  assert.equal(await page.$eval(form+' [data-grant="invoices"] input[value="none"]',e=>e.disabled),true)
  await page.select(form+' select[name="role"]','editor')
  assert.equal(await page.$eval(form+' [data-grant="finance"] input:checked',e=>e.value),'none')
  await click(form+' [data-grant="tasks"] input[value="view"] + span')
  assert.equal(await page.$eval(form+' [data-grant="dailyreports"] input:checked',e=>e.value),'edit')
  const data=await page.$eval(form,e=>Object.fromEntries(new FormData(e)))
  assert.equal(data['permissions[tasks]'],'view')
  assert.equal(data['permissions[dailyreports]'],undefined)
  await click(form+' [data-grant="tasks"] input[value="none"] + span')
  assert.equal(await page.$eval(form+' [data-grant="dailyreports"] input:checked',e=>e.value),'none')
  await page.select(form+' select[name="role"]','admin')
  assert.ok(await page.$eval(form+' [data-grants]',e=>e.hidden && e.disabled))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
})
