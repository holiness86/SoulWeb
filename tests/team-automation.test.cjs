const {test}=require('node:test')
const assert=require('node:assert/strict')
const mongoose=require('mongoose')
const {once}=require('node:events')
const express=require('express')
const auto=require('../controllers/team-automation')
const analytics=require('../controllers/team-performance')
const {createRenewalDraft}=require('../controllers/renewal-draft')
const {dateKey}=require('../controllers/crm')
const push=require('../push')
const Notice=mongoose.model('AdminNotice')
const User=require('../models/user.model'),Task=require('../models/task.model'),Ticket=require('../models/Ticket.model'),Project=require('../models/project.model'),Prospect=require('../models/prospect.model'),Invoice=require('../models/invoice.model'),Client=require('../models/client.model'),Report=require('../models/dailyReport.model'),Subscription=require('../models/subscription.model')
const id=n=>String(n).padStart(24,'0')
const query=value=>({select(){return this},sort(){return this},limit(){return this},lean:async()=>value})
const now=new Date('2026-12-29T06:30:00Z') // 10 AM Tehran, Tuesday.
test('automation is disabled by default, respects Tehran time, workdays and validated settings',()=>{
 const empty=auto.normalized(null);assert.deepEqual(auto.dueRules(empty,now,true),[])
 let config=auto.parseSettings({rules:['tasks','dailyreports','renewals'],morning:'09:00',reportTime:'17:00',weekdays:['0','1','2','3','4','6']})
 assert.deepEqual(auto.dueRules(config,now),['tasks','renewals'])
 assert.deepEqual(auto.dueRules(config,new Date('2027-01-01T15:00:00Z')),['renewals']) // Friday
 assert.deepEqual(auto.dueRules(config,new Date('2026-12-29T14:00:00Z')),['tasks','dailyreports','renewals'])
 assert.equal(auto.parseSettings({rules:['bogus'],morning:'09:00',reportTime:'17:00',weekdays:'1'}),null)
 assert.equal(auto.parseSettings({morning:'99:99',reportTime:'17:00',weekdays:'1'}),null)
 assert.equal(auto.parseSettings({morning:'09:00',reportTime:'17:00',weekdays:[]}),null)
 assert.equal(auto.queueSpecs(now).tasks.filter.dueDate.$lt.toISOString(),'2026-12-28T20:30:00.000Z')
})
test('daily digest runs once per rule and confines counts to entitled team members',async t=>{
 let config=auto.defaults(),runs=new Map()
 const admin={_id:id(1),role:'admin'},member={_id:id(2),role:'editor',permissions:{tasks:'edit'}},denied={_id:id(3),role:'editor',permissions:{projects:'edit'}}
 t.mock.method(auto.Config,'findById',()=>query(config))
 t.mock.method(auto.Run,'findOneAndUpdate',(filter,update)=>{
  if(runs.has(filter._id))return {lean:async()=>{const err=Error('duplicate');err.code=11000;throw err}}
  const row={_id:filter._id,...update.$set};runs.set(filter._id,row);return query(row)
 })
 t.mock.method(auto.Run,'updateOne',async(f,u)=>{assert.equal(runs.get(f._id).lease,f.lease);Object.assign(runs.get(f._id),u.$set);return {matchedCount:1}})
 t.mock.method(User,'find',()=>query([admin,member,denied]))
 t.mock.method(Task,'aggregate',async p=>{assert.equal(p[0].$match.isDone,false);return [{_id:id(2),count:2},{_id:id(3),count:3},{_id:null,count:1}]})
 let sent=[]
 t.mock.method(push,'digest',async(kind,person,day,body)=>{sent.push({kind,id:String(person._id),day,body});return true})
 assert.deepEqual(await auto.runDue({now,force:true}),[]);assert.equal(runs.size,0)
 config.rules.tasks=true
 const result=await auto.runDue({now});assert.equal(result[0].status,'complete');assert.equal(result[0].examined,6);assert.equal(result[0].created,2)
 assert.deepEqual(sent.map(r=>r.id),[id(1),id(2)]);assert.match(sent[0].body,/۶/);assert.match(sent[1].body,/۲/)
 assert.deepEqual(await auto.runDue({now,force:true}),[]);assert.equal(sent.length,2)
 const next=await auto.runDue({now:new Date(+now+86400000)});assert.equal(next[0].created,2);assert.equal(sent.length,4)
})
test('digest inbox deduplication uses local day and rechecks permission and personal preferences',async t=>{
 const person={_id:new mongoose.Types.ObjectId(),role:'editor',permissions:{prospects:'edit'},accessVersion:0,notificationPreferences:{}}
 const items=new Map(),today=dateKey()
 t.mock.method(Notice,'updateOne',async(f,u)=>{if(items.has(f._id))return {upsertedCount:0};items.set(f._id,{_id:f._id,...u.$setOnInsert});return {upsertedCount:1}})
 t.mock.method(Notice,'findOneAndUpdate',()=>query(null))
 t.mock.method(User,'findOne',()=>query(person))
 t.mock.method(Notice,'find',()=>query([...items.values()]))
 assert.equal(await push.digest('operationsCrm',person,today,'۲ مورد'),true)
 assert.equal(await push.digest('operationsCrm',person,today,'۲ مورد'),false)
 assert.ok(!await push.digest('operationsInvoices',person,today,'ممنوع'))
 await push.digest('operationsCrm',person,'2026-01-01','شاخص قدیمی')
 async function inbox(){return new Promise((resolve,reject)=>push.inbox({session:{user:{id:person._id,accessVersion:0}}},{locals:{access:p=>person.permissions[p]},json:resolve,sendStatus:reject}).catch(reject))}
 let data=await inbox();assert.equal(data.items.length,1);assert.equal(data.items[0].href,'/sw-admin/prospects?follow=due')
 person.notificationPreferences.operationsCrm=false;assert.equal((await inbox()).items.length,0)
 person.notificationPreferences.operationsCrm=true;delete person.permissions.prospects;assert.equal((await inbox()).items.length,0)
})
test('renewal automation creates only one draft per subscription per day, reuses an existing invoice and skips inactive customers',async t=>{
 let active=true,sub={_id:id(4),client:id(5),active:true,nextRenewal:'2026-12-28',period:'monthly',anchorDay:7,amount:3000000,title:'پشتیبانی'}
 let invoices=[],pushes=0
 t.mock.method(Subscription,'findOne',f=>query(sub.active&&f.nextRenewal===sub.nextRenewal?{...sub}:null))
 t.mock.method(Client,'exists',async()=>active?{}:null)
 t.mock.method(Invoice,'findOne',f=>query(invoices.find(x=>x.invoiceNumber===f.invoiceNumber)||null))
 t.mock.method(Invoice,'create',async fields=>{const row={_id:id(6),...fields};invoices.push(row);return row})
 t.mock.method(Subscription,'updateOne',async(f,u)=>{if(f.nextRenewal!==sub.nextRenewal)return{matchedCount:0};Object.assign(sub,u.$set);return{matchedCount:1}})
 t.mock.method(push,'invoice',async()=>{pushes++})
 const first=await createRenewalDraft({id:sub._id,renewal:sub.nextRenewal,today:'2026-12-29',automatic:true})
 assert.equal(first.created,true);assert.equal(first.invoice.status,'draft');assert.equal(first.invoice.automationSource,'subscription-renewal');assert.equal(first.invoice.createdBy,undefined);assert.equal(sub.nextRenewal,'2027-01-27');assert.equal(pushes,1)
 assert.equal((await createRenewalDraft({id:sub._id,renewal:'2026-12-28',today:'2026-12-29',automatic:true})).state,'skipped')
 // If the preceding renewal committed but advancement failed, reuse the already issued draft.
 sub.nextRenewal='2026-12-28';delete sub.automationLastDay
 const recovered=await createRenewalDraft({id:sub._id,renewal:sub.nextRenewal,today:'2026-12-29',automatic:true})
 assert.equal(recovered.created,false);assert.equal(recovered.advanced,true);assert.equal(invoices.length,1);assert.equal(pushes,1)
 sub.nextRenewal='2026-11-28';sub.automationLastDay='2026-12-29'
 assert.equal((await createRenewalDraft({id:sub._id,renewal:sub.nextRenewal,today:'2026-12-29',automatic:true})).state,'skipped')
 active=false;delete sub.automationLastDay;assert.equal((await createRenewalDraft({id:sub._id,renewal:sub.nextRenewal,today:'2026-12-29',automatic:true})).state,'skipped')
})
test('team reporting counts only measured deadlines and actual first replies; owner routes reject members and validate CSRF',async t=>{
 const members=[{_id:id(1),role:'admin',name:'مدیر'},{_id:id(2),role:'editor',name:'عضو',permissions:{tasks:'edit'}}]
 const tasks={created:[{_id:id(2),created:4}],done:[{_id:id(2),done:3,measured:2,onTime:1}],open:[{_id:id(2),open:4,late:2}]}
 const monthly=analytics.combine(members,tasks,[{_id:id(2),reports:5,blockers:1}]);assert.equal(monthly.find(r=>r.id===id(2)).rate,50);assert.equal(monthly.find(r=>r.id===id(1)).rate,null)
 assert.equal(analytics.rangeFor('7',now).startDay,'2026-12-23')
 assert.match(JSON.stringify(analytics.taskPipeline(analytics.rangeFor('7',now))),/Asia\/Tehran/)
 assert.match(JSON.stringify(analytics.ticketPipeline(analytics.rangeFor('7',now))),/first.sender/)
 let role='editor',saved=null,ran=0
 t.mock.method(User,'findOne',()=>query({role,permissions:{tasks:'edit'},accessVersion:0}))
 t.mock.method(User,'find',()=>query(members))
 for(const Model of [Task,Ticket,Project,Prospect,Invoice])t.mock.method(Model,'countDocuments',async()=>2)
 t.mock.method(Task,'aggregate',async()=>[tasks])
 t.mock.method(Ticket,'aggregate',async()=>[{requests:3,replied:2,avgMinutes:42,closed:1}])
 t.mock.method(Report,'aggregate',async()=>[{_id:id(2),reports:5,blockers:1}])
 t.mock.method(Report,'distinct',async()=>[id(2)])
 t.mock.method(Subscription,'aggregate',async()=>[{count:[{value:1}],rows:[]}])
 t.mock.method(auto.Config,'findById',()=>query(null));t.mock.method(auto.Config,'updateOne',async(f,u)=>{saved=u.$set;return {matchedCount:1}})
 t.mock.method(auto.Run,'find',()=>query([]))
 t.mock.method(auto,'runDue',async()=>{ran++;return []})
 const session={user:{id:id(1),name:'مدیر',accessVersion:0}},app=express()
 app.set('view engine','ejs');app.use(express.urlencoded({extended:true}),(req,res,next)=>{req.session=session;Object.assign(res.locals,{themeColor:'#111111',lightThemeColor:'#fff',origin:'https://soulweb.ir',cspNonce:'test'});next()},require('../middlewares/flash'),require('../routes/team-automation'),require('../middlewares/error'))
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));const base='http://127.0.0.1:'+server.address().port+'/sw-admin/automations'
 assert.equal((await fetch(base)).status,403);role='admin'
 const response=await fetch(base+'?range=7');assert.equal(response.status,200);const html=await response.text();assert.match(html,/عملکرد واقعی تیم/);assert.match(html,/پیش نویس تمدید خدمات دوره ای/);assert.match(html,/۴۲ دقیقه/);assert.match(html,/۵۰٪/)
 const post=(p,body)=>fetch(base+p,{method:'POST',redirect:'manual',body:new URLSearchParams(body)})
 assert.equal((await post('/settings',{token:'bad',morning:'09:00',reportTime:'17:00',weekdays:'6',rules:'tasks'})).status,403)
 assert.equal((await post('/settings',{token:session.automationToken,morning:'09:00',reportTime:'17:00',weekdays:'6',rules:'tasks'})).status,303);assert.equal(saved.rules.tasks,true);assert.equal(saved.rules.renewals,false)
 assert.equal((await post('/run',{token:session.automationToken})).status,303);assert.equal(ran,1)
 assert.equal((await fetch(base+'/performance.csv?range=7')).status,200)
})
