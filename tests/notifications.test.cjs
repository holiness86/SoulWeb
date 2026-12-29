const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const express = require('express')
const mongoose = require('mongoose')
const User = require('../models/user.model')
const Project = require('../models/project.model')
const push = require('../push')
const Notice = mongoose.model('AdminNotice')
const query = value => ({ select() { return this }, sort() { return this }, limit() { return this }, lean: async () => value })

test('personal notification preferences validate session, scope and types over HTTP', async t => {
  const id = new mongoose.Types.ObjectId()
  const user = { _id: id, role: 'editor', permissions: { projects: 'view' }, accessVersion: 2, notificationPreferences: {} }
  t.mock.method(User, 'findOne', () => query(user))
  t.mock.method(User, 'updateOne', async (filter, change) => {
    assert.equal(String(filter._id),String(id)); assert.equal(filter.accessVersion,2)
    for (const [key, enabled] of Object.entries(change.$set)) user.notificationPreferences[key.split('.')[1]] = enabled
    return { matchedCount: 1 }
  })
  const app = express(); app.use(express.json())
  app.use((req,res,next) => { req.session = { user: req.get('X-Anonymous') ? null : { id, accessVersion: req.get('X-Stale') ? 1 : 2 } }; next() })
  push.install(app)
  const server=app.listen(0,'127.0.0.1'); await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const url='http://127.0.0.1:'+server.address().port+'/sw-admin/api/notifications/preferences'
  const initial=await (await fetch(url)).json()
  assert.deepEqual(initial.preferences.map(item=>[item.key,item.enabled]),[['projectsCreated',true],['projectsStatus',true],['operationsProjects',true]])
  const send=(preferences,headers={})=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-SW-Notifications':'1',...headers},body:JSON.stringify({preferences})})
  const saved=await send({projectsStatus:false})
  assert.equal(saved.status,200); assert.equal((await saved.json()).preferences.find(item=>item.key==='projectsStatus').enabled,false)
  assert.equal((await send({invoicesCreated:true})).status,400)
  assert.equal((await send({projectsStatus:'false'})).status,400)
  assert.equal((await send({projectsStatus:true},{'Sec-Fetch-Site':'cross-site'})).status,403)
  assert.equal((await send({projectsStatus:true},{'X-SW-Notifications':'0'})).status,403)
  assert.equal((await send({projectsStatus:true},{'X-Stale':'1'})).status,403)
  assert.equal((await fetch(url,{headers:{'X-Anonymous':'1'}})).status,403)
  assert.equal(user.notificationPreferences.projectsStatus,false)
})

test('entity notifications are scoped, preference-aware and deduplicated by actual status change', async t => {
  const admin={_id:new mongoose.Types.ObjectId(),role:'admin',notificationPreferences:{projectsStatus:false}}
  const member={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{projects:'view'}}
  const blocked={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{tasks:'edit'}}
  const finance={_id:new mongoose.Types.ObjectId(),role:'accountant'}
  const users=[admin,member,blocked,finance]
  t.mock.method(User,'find',()=>query(users))
  const entries = new Map()
  t.mock.method(Notice,'updateOne',async(filter,change)=>{
    if(entries.has(filter._id))return {upsertedCount:0}
    entries.set(filter._id,{_id:filter._id,...change.$setOnInsert});return {upsertedCount:1}
  })
  t.mock.method(Notice,'findOneAndUpdate',()=>query(null)) // no real device or network access
  const p={_id:new mongoose.Types.ObjectId(),title:'نمونه',status:'active',__v:0}
  await push.entity('Project',p)
  await push.entity('Project',p)
  await push.entity('Project',p,'active')
  assert.equal(entries.size,2)
  await push.entity('Project',{...p,status:'done',__v:1},'active')
  assert.equal(entries.size,3)
  const status=[...entries.values()].find(item=>item.kind==='projectsStatus')
  assert.equal(String(status.user),String(member._id));assert.match(status.body,/انجام شده/)
  await push.entity('BlogPost',{_id:new mongoose.Types.ObjectId(),title:'مقاله',status:'draft',__v:0})
  await push.entity('Portfolio',{_id:new mongoose.Types.ObjectId(),title:'نمونه کار',isPublished:true,__v:0},false)
  await push.invoice({_id:new mongoose.Types.ObjectId(),invoiceNumber:'INV-1',status:'draft',__v:0})
  assert.ok([...entries.values()].some(item=>item.kind==='blogCreated' && String(item.user)===String(admin._id)))
  assert.ok([...entries.values()].some(item=>item.kind==='portfolioStatus' && String(item.user)===String(admin._id)))
  assert.equal([...entries.values()].filter(item=>item.kind==='invoicesCreated').length,2)
  assert.ok(![...entries.values()].some(item=>String(item.user)===String(blocked._id)))
})

test('inbox revalidates recipient permissions, preferences and current entities including legacy notices', async t => {
  const id=new mongoose.Types.ObjectId(), entity=new mongoose.Types.ObjectId(), deleted=new mongoose.Types.ObjectId()
  const user={_id:id,role:'editor',permissions:{projects:'view'},accessVersion:0,notificationPreferences:{projectsStatus:false}}
  const created={_id:'a',user:id,page:'projects',entity,title:'پروژه جدید',body:'عنوان',createdAt:new Date(),kind:'projectsCreated'}
  const disabled={...created,_id:'b',kind:'projectsStatus'}
  const wrong={...created,_id:'c',page:'invoices',kind:'invoicesCreated'}
  const gone={...created,_id:'d',entity:deleted}
  t.mock.method(User,'findOne',()=>query(user))
  t.mock.method(Notice,'find',()=>query([created,disabled,wrong,gone]))
  t.mock.method(Project,'find',()=>query([{_id:entity}]))
  const data=await new Promise((resolve,reject)=>{
    push.inbox({session:{user:{id,accessVersion:0}}},{locals:{access:page=>page==='projects'},json:resolve,sendStatus:reject}).catch(reject)
  })
  assert.deepEqual(data.items.map(item=>item.id),['a'])
  assert.equal(data.items[0].href,'/sw-admin/projects#'+entity)
  assert.equal(push.noticeKind({page:'invoices'}),'invoicesCreated')
  assert.equal(push.noticeKind({page:'tasks',deadline:new Date()}),'tasksDue')
})
