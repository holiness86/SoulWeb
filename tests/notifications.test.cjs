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

test('ticket, CRM and comment notifications reach only appropriate active recipients and keep visitor details private', async t => {
  const owner={_id:new mongoose.Types.ObjectId(),role:'admin',notificationPreferences:{}}
  const assignee={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{tickets:'edit'}}
  const other={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{tickets:'edit'}}
  const moderator={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{reviews:'edit'}}
  const disabled={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{reviews:'edit'},notificationPreferences:{commentsCreated:false}}
  const people=[owner,assignee,other,moderator,disabled]
  t.mock.method(User,'find',()=>query(people))
  const entries = new Map()
  t.mock.method(Notice,'updateOne',async(filter,change)=>{
    if(entries.has(filter._id))return {upsertedCount:0}
    entries.set(filter._id,{_id:filter._id,...change.$setOnInsert});return {upsertedCount:1}
  })
  t.mock.method(Notice,'findOneAndUpdate',()=>query(null))
  const recipients = kind => [...entries.values()].filter(i=>i.kind===kind).map(i=>String(i.user)).sort()
  const ticket={_id:new mongoose.Types.ObjectId(),assignedTo:assignee._id,subject:'درخواست طراحی',status:'open',__v:1}
  await push.ticket(ticket)
  await push.ticket(ticket)
  assert.deepEqual(recipients('ticketsCreated'),[String(owner._id),String(assignee._id)].sort())
  await push.ticket(ticket,'تیکت به شما واگذار شد','assigned:1')
  assert.deepEqual(recipients('ticketsAssigned'),[String(assignee._id)])
  await push.ticket(ticket,'پاسخ جدید تیکت','reply:2',assignee._id)
  assert.deepEqual(recipients('ticketsReply'),[String(owner._id)])
  await push.ticketStatus({...ticket,status:'closed',__v:2},'open')
  assert.deepEqual(recipients('ticketsStatus'),[String(owner._id),String(assignee._id)].sort())
  const unassigned={...ticket,_id:new mongoose.Types.ObjectId(),assignedTo:null}
  await push.ticket(unassigned)
  assert.equal(recipients('ticketsCreated').filter(id=>id===String(owner._id)).length,2)
  await push.comment({_id:new mongoose.Types.ObjectId(),status:'pending',targetType:'portfolio',targetTitle:'نمونه کار',authorName:'visitor-private',authorEmail:'private@test.example',text:'private comment'})
  await push.comment({_id:new mongoose.Types.ObjectId(),status:'approved',targetType:'blog',targetTitle:'مقاله'})
  assert.deepEqual(recipients('commentsCreated'),[String(owner._id),String(moderator._id)].sort())
  const comments=[...entries.values()].filter(i=>i.kind==='commentsCreated')
  assert.ok(comments.every(i=>i.body==='نمونه کار' && i.title.includes('نمونه کار') && !JSON.stringify(i).includes('private')))
  assert.equal(push.href(comments[0]),'/sw-admin/reviews/comments?comment='+comments[0].entity+'#comment-'+comments[0].entity)
  const prospect={_id:new mongoose.Types.ObjectId(),firstName:'علی',lastName:'تست',stage:'جدید',__v:0,updatedAt:new Date()}
  await push.entity('Prospect',prospect)
  await push.entity('Prospect',{...prospect,stage:'در حال مذاکره',updatedAt:new Date(+prospect.updatedAt+100)},'جدید')
  await push.entity('Prospect',{...prospect,stage:'جدید',updatedAt:new Date(+prospect.updatedAt+200)},'در حال مذاکره')
  await push.entity('Prospect',{...prospect,stage:'در حال مذاکره',updatedAt:new Date(+prospect.updatedAt+300)},'جدید')
  assert.equal(recipients('prospectsCreated').length,1)
  assert.equal(recipients('prospectsStatus').length,3)
  assert.equal(push.href([...entries.values()].find(i=>i.kind==='prospectsCreated')),'/sw-admin/prospects/'+prospect._id)
})

test('notification images are safe local paths; status and warning icons reflect actual event',async t=>{
  const owner={_id:new mongoose.Types.ObjectId(),role:'admin'}
  t.mock.method(User,'find',()=>query([owner]))
  const entries=[]
  t.mock.method(Notice,'updateOne',async(filter,change)=>{entries.push(change.$setOnInsert);return {upsertedCount:1}})
  t.mock.method(Notice,'findOneAndUpdate',()=>query(null))
  const image='/uploads/media/123abc.webp'
  await push.entity('BlogPost',{_id:new mongoose.Types.ObjectId(),title:'مقاله پیش نویس',status:'draft',coverImage:image})
  await push.entity('BlogPost',{_id:new mongoose.Types.ObjectId(),title:'مقاله منتشر شده',status:'published',coverImage:image},'draft')
  await push.entity('Portfolio',{_id:new mongoose.Types.ObjectId(),title:'نمونه کار',isPublished:true,coverImage:'https://example.test/track.png'})
  assert.equal(entries[0].image,undefined)
  assert.equal(entries[1].image,image)
  assert.equal(entries[2].image,undefined)
  assert.deepEqual(push.noticeVisual(entries[1]),{icon:'check2-circle',tone:'success',image})
  assert.deepEqual(push.noticeVisual({kind:'operationsInvoices'}),{icon:'receipt',tone:'warning'})
  for(const path of ['//example.test/a.jpg','/uploads/../private.png','/uploads/%2e%2e/a.jpg','javascript:alert(1)','/uploads/a.svg','/uploads/a.png?q=1']){
    assert.equal(push.safeImage(path),undefined)
  }
})

test('service worker preserves safe deep links for every notice and rejects unrelated URL and image', async()=>{
  const {readFileSync}=require('node:fs'),vm=require('node:vm')
  const listeners={},shown=[],opened=[]
  vm.runInNewContext(readFileSync(require.resolve('../public/sw-admin/service-worker.js'),'utf8'),{
    self:{addEventListener:(name,fn)=>listeners[name]=fn,registration:{scope:'https://example.test/sw-admin/',showNotification:async(title,opts)=>shown.push([title,opts])},
      clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}},URL
  })
  const id='a'.repeat(24)
  for(const url of ['/sw-admin/tasks','/sw-admin/tickets','/sw-admin/invoices','/sw-admin/projects','/sw-admin/dailyreports','/sw-admin/prospects?follow=due','/sw-admin/prospects/'+id,'/sw-admin/clients/'+id,'/sw-admin/blog#'+id,'/sw-admin/reviews/comments?comment='+id+'#comment-'+id]){
    let promise
    listeners.push({data:{json:()=>({title:'اعلان',body:'متن',url,tag:'test',icon:'/sw-admin/notice-icons/tasks.png',image:'/uploads/media/test.webp'})},waitUntil:p=>promise=p})
    await promise
    const [,options]=shown.at(-1)
    assert.equal(options.data.url,url)
    assert.equal(options.image,'/uploads/media/test.webp')
    assert.equal(options.icon,'/sw-admin/notice-icons/tasks.png')
    assert.equal(options.renotify,false)
    listeners.notificationclick({notification:{close(){},data:options.data},waitUntil:p=>promise=p})
    await promise
    assert.equal(opened.at(-1),'https://example.test'+url)
  }
  let promise
  listeners.push({data:{json:()=>({url:'//evil.test',icon:'https://evil.test/icon.png',image:'//evil.test/pixel.png'})},waitUntil:p=>promise=p})
  await promise
  assert.equal(shown.at(-1)[1].data.url,'/sw-admin/')
  assert.equal(shown.at(-1)[1].icon,'/sw-admin/icon-192.png?v=4')
  assert.equal(shown.at(-1)[1].image,undefined)
})
