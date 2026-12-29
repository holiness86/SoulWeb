const test = require('node:test')
const assert = require('node:assert/strict')
const {once}=require('node:events')
const express = require('express')
const User=require('../models/user.model')
const Ticket=require('../models/Ticket.model')
const {requireAdminAuth}=require('../middlewares/auth')
const errorHandler=require('../middlewares/error')
const query=value=>({select(){return this},lean:async()=>value})

test('authenticated users can manage personal settings without CMS permission; expired API sessions return JSON',async t=>{
  const member={role:'editor',permissions:{projects:'view'},accessVersion:3}
  const viewer={role:'editor',permissions:{settings:'view'},accessVersion:3}
  const owner={role:'admin',accessVersion:3}
  t.mock.method(Ticket,'countDocuments',async()=>0)
  t.mock.method(User,'findOne',({ _id })=>query({member,viewer,owner}[_id]))
  const app=express()
  app.use(express.json(),(req,res,next)=>{
    req.session={user:req.get('x-user')?{id:req.get('x-user'),name:'Test',accessVersion:req.get('x-stale')?2:3}:null}
    next()
  })
  app.all('/sw-admin{/*path}',requireAdminAuth,(req,res)=>res.json({readOnly:res.locals.readOnly,settings:res.locals.access('settings'),manageAccounts:res.locals.manageAccounts}))
  app.use(errorHandler)
  const server=app.listen(0,'127.0.0.1');await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base='http://127.0.0.1:'+server.address().port
  const request=(path,user='member',method='GET',headers={})=>fetch(base+path,{method,redirect:'manual',headers:{...(user?{'x-user':user}:{}),...headers}})
  for(const tab of ['','?tab=profile','?tab=appearance','?tab=notifications','?tab=security']){
    const r=await request('/sw-admin/settings'+tab);assert.equal(r.status,200);assert.equal((await r.json()).readOnly,false)
  }
  for(const action of ['profile','password'])assert.equal((await request('/sw-admin/settings/'+action,'member','POST')).status,200)
  for(const tab of ['general','about','seo','site','accounts'])assert.equal((await request('/sw-admin/settings?tab='+tab)).status,403)
  for(const action of ['', '/banners','/accounts','/categories'])assert.equal((await request('/sw-admin/settings'+action,'member','POST')).status,403)
  const cmsView=await request('/sw-admin/settings?tab=about','viewer');assert.equal(cmsView.status,200);assert.equal((await cmsView.json()).readOnly,true)
  assert.equal((await request('/sw-admin/settings','viewer','POST')).status,403)
  assert.equal((await request('/sw-admin/settings?tab=security','viewer')).status,200)
  assert.equal((await request('/sw-admin/settings?tab=about','owner')).status,200)
  assert.equal((await request('/sw-admin/settings','owner','POST')).status,200)
  const html=await request('/sw-admin/projects','');assert.equal(html.status,302);assert.equal(html.headers.get('location'),'/sw-admin/login')
  const api=await request('/sw-admin/api/search','');assert.equal(api.status,401);assert.equal((await api.json()).success,false)
  const stale=await request('/sw-admin/projects','member','POST',{'Accept':'application/json','x-stale':'1'});assert.equal(stale.status,401);assert.match((await stale.json()).message,/نشست/)
  const blocked=await request('/sw-admin/projects','member','POST',{'Accept':'application/json'});assert.equal(blocked.status,403);assert.equal((await blocked.json()).success,false)
})

test('personal settings render without reading website settings; malformed project fields are rejected',async t=>{
  const Setting=require('../models/setting.model')
  const activity=require('../models/activity.model')
  const actions=require('../admin-actions')
  const push=require('../push')
  const id='0123456789abcdef01234567'
  const member={_id:id,name:'Test User',email:'user@example.test',role:'editor',permissions:{projects:'edit',tickets:'edit'},accessVersion:0}
  t.mock.method(User,'findOne',()=>query(member))
  t.mock.method(User,'findById',()=>query(member))
  t.mock.method(User,'find',()=>({select(){return this},sort(){return this},lean:async()=>[member]}))
  t.mock.method(Ticket,'countDocuments',async()=>0)
  const readSite=t.mock.method(Setting,'findOne',()=>{throw Error('Personal settings must not read CMS')})
  t.mock.method(actions,'create',async(req,Model,fields)=>({...fields,_id:id}))
  t.mock.method(push,'ticket',async()=>{})
  t.mock.method(activity,'create',async()=>{throw Error('activity unavailable')})
  t.mock.method(console,'warn',()=>{})
  const app=express()
  app.set('view engine','ejs')
  app.use(express.json(),express.urlencoded({extended:true}),(req,res,next)=>{
    req.session={user:{id,name:member.name,accessVersion:0}}
    Object.assign(res.locals,{themeColor:'#111111',lightThemeColor:'#ffffff',cspNonce:'test',origin:'https://example.test'})
    next()
  })
  app.use(require('../routes/settings'),require('../routes/projects'),require('../routes/tickets'))
  app.use(errorHandler)
  const server=app.listen(0,'127.0.0.1');await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base='http://127.0.0.1:'+server.address().port
  const page=await fetch(base+'/sw-admin/settings?tab=security');assert.equal(page.status,200)
  const html=await page.text()
  assert.match(html,/\/sw-admin\/settings\/password/)
  assert.doesNotMatch(html,/\/sw-admin\/settings\?tab=seo/)
  assert.equal(readSite.mock.callCount(),0)
  const data={title:['not a string'],client:id,category:id}
  for(const path of ['/sw-admin/projects/add','/sw-admin/projects/'+id+'/update']){
    const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
    assert.equal(response.status,400)
  }
  const ticket=await fetch(base+'/sw-admin/tickets',{method:'POST',redirect:'manual',body:new URLSearchParams({name:'Test client',email:'client@example.test',subject:'Test subject',body:'Test message',department:'general'})})
  assert.equal(ticket.status,302);assert.match(decodeURIComponent(ticket.headers.get('location')),/success=تیکت ثبت شد/)
})
