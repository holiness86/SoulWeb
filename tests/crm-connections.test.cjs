const {test}=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const express=require('express')
const mongoose=require('mongoose')
const User=require('../models/user.model')
const Ticket=require('../models/Ticket.model')
const Prospect=require('../models/prospect.model')
const Client=require('../models/client.model')
const Project=require('../models/project.model')
const Category=require('../models/category')
const Invoice=require('../models/invoice.model')
const actions=require('../admin-actions')
const {phoneVariants,contactMatch}=require('../controllers/crm')
const id=n=>String(n).padStart(24,'0')
const query=value=>({select(){return this},sort(){return this},limit(){return this},skip(){return this},populate(){return this},lean:async()=>value,then(resolve,reject){return Promise.resolve(value).then(resolve,reject)}})
const doc=x=>({...x,id:String(x._id),toObject(){return {...x}}})

test('CRM contact identity supports Iranian number formats and exact email matching',()=>{
  assert.deepEqual(phoneVariants('۰۹۱۲ ۳۴۵ ۶۷۸۹'),['09123456789','+989123456789','00989123456789','989123456789'])
  assert.deepEqual(contactMatch({phone:'',email:' TEST@EXAMPLE.TEST '}),{$or:[{email:'test@example.test'}]})
  assert.equal(contactMatch({phone:'invalid',email:'invalid'}),null)
})

test('ticket to CRM, conversion, project creation and customer file stay linked over HTTP',async t=>{
  const user={_id:id(1),role:'editor',permissions:{prospects:'edit',tickets:'edit',clients:'edit',projects:'edit',invoices:'view'},accessVersion:0}
  const ticket={_id:id(2),ticketNo:'TCK-1000',subject:'طراحی وب سایت',requesterName:'مشتری نمونه',requesterPhone:'09123456789',requesterEmail:'test@example.test',messages:[{sender:'client',body:'شرح درخواست نمونه'}],status:'open'}
  let lead=null,customer=null,project=null,createdLeads=0,createdClients=0,createdProjects=0
  const category={_id:id(4),title:'طراحی سایت'}
  const session={user:{id:user._id,name:'Test',accessVersion:0}}
  t.mock.method(User,'findOne',()=>query(user))
  t.mock.method(require('../push'),'entity',async()=>{})
  t.mock.method(Ticket,'countDocuments',async()=>ticket.client?1:0)
  t.mock.method(Ticket,'findById',()=>query(ticket))
  t.mock.method(Ticket,'find',()=>query(ticket.prospect?[ticket]:[]))
  t.mock.method(Ticket,'updateOne',async(f,u)=>{if(ticket.prospect||ticket.client)return {matchedCount:0};Object.assign(ticket,u.$set);return {matchedCount:1}})
  t.mock.method(Ticket,'updateMany',async(f,u)=>{if(ticket.prospect===f.prospect&&!ticket.client)Object.assign(ticket,u.$set);return {matchedCount:1}})
  t.mock.method(Prospect,'findById',()=>query(lead&&doc(lead)))
  t.mock.method(Prospect,'exists',async f=>lead&&String(f._id)===lead._id&&(!f.client||f.client===lead.client)?{_id:lead._id}:null)
  t.mock.method(Prospect,'findOne',f=>query(lead&&String(f._id)===lead._id&&(!f.client||f.client===lead.client)?doc(lead):null))
  t.mock.method(Prospect,'find',()=>query(lead?[lead]:[]))
  t.mock.method(Prospect,'countDocuments',async()=>lead?1:0)
  t.mock.method(Prospect,'distinct',async()=>lead?.client?[lead._id]:[])
  t.mock.method(Prospect,'findOneAndUpdate',async(f,u,o)=>{
    if(u.$setOnInsert){if(!lead){lead={_id:String(f._id),...u.$setOnInsert};createdLeads++}return doc(lead)}
    if(lead.client||lead.stage!==f.stage)return null;Object.assign(lead,u.$set);return doc(lead)
  })
  t.mock.method(Client,'findOne',()=>query(customer&&doc(customer)))
  t.mock.method(Client,'findById',f=>query(customer&&String(f)===customer._id?customer:null))
  t.mock.method(Client,'find',()=>query(customer?[customer]:[]))
  t.mock.method(Client,'exists',async f=>customer&&String(f._id)===customer._id?{_id:customer._id}:null)
  t.mock.method(Client,'findOneAndUpdate',async(f,u)=>{if(!customer){customer={_id:id(3),...u.$setOnInsert};createdClients++}return doc(customer)})
  t.mock.method(Category,'find',()=>query([category]))
  t.mock.method(Category,'exists',async()=>({_id:category._id}))
  t.mock.method(Project,'find',()=>query(project?[project]:[]))
  t.mock.method(Project,'countDocuments',async()=>project?1:0)
  t.mock.method(Invoice,'find',()=>query([]))
  t.mock.method(Invoice,'countDocuments',async()=>0)
  t.mock.method(actions,'create',async(req,Model,values)=>{assert.equal(Model,Project);project={_id:id(5),...values};createdProjects++;return project})
  const app=express();app.set('view engine','ejs');app.use(express.urlencoded({extended:true}),(req,res,next)=>{
    req.session=session;Object.assign(res.locals,{themeColor:'#111111',lightThemeColor:'#fff',cspNonce:'test',origin:'https://example.test'});next()
  })
  app.use(require('../routes/prospects'),require('../routes/clients'),require('../routes/projects'));app.use(require('../middlewares/error'))
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base='http://127.0.0.1:'+server.address().port
  const route='/sw-admin/prospects'
  const get=path=>fetch(base+path,{redirect:'manual'})
  const post=(path,fields)=>fetch(base+path,{method:'POST',redirect:'manual',body:new URLSearchParams(fields)})
  const form=await get(route+'/new?ticket='+ticket._id);assert.equal(form.status,200);const html=await form.text();assert.match(html,/شرح درخواست نمونه/);assert.match(html,/test@example.test/)
  const token=html.match(/name="token" value="([^"]+)"/)[1]
  const fields={token,sourceTicket:ticket._id,firstName:'مشتری',lastName:'نمونه',phone:ticket.requesterPhone,email:ticket.requesterEmail,need:ticket.subject,stage:'توافق شد'}
  const imported=await post(route,fields);assert.equal(imported.status,303);assert.equal(createdLeads,1);assert.equal(ticket.prospect,lead._id)
  assert.equal((await post(route,fields)).status,303);assert.equal(createdLeads,1)
  const convert=await post(route+'/'+lead._id+'/convert',{token});assert.equal(convert.status,303);assert.equal(createdClients,1);assert.equal(lead.client,customer._id);assert.equal(ticket.client,customer._id)
  assert.equal((await post(route+'/'+lead._id+'/convert',{token})).status,303);assert.equal(createdClients,1)
  const projectPage=await get('/sw-admin/projects?client='+customer._id+'&prospect='+lead._id);assert.equal(projectPage.status,200);assert.match(await projectPage.text(),/projectOriginId/)
  const payload={title:'پروژه نمونه',client:customer._id,category:category._id,sourceProspect:lead._id}
  assert.equal((await post('/sw-admin/projects/add',{...payload,sourceProspect:id(8)})).status,400);assert.equal(createdProjects,0)
  const registered=await post('/sw-admin/projects/add',payload);assert.equal(registered.status,302);assert.equal(project.sourceProspect,lead._id);assert.equal(project.client,customer._id)
  const dossier=await get('/sw-admin/clients/'+customer._id);assert.equal(dossier.status,200);const full=await dossier.text();assert.match(full,/پروژه نمونه/);assert.match(full,/TCK-1000/);assert.match(full,/پرونده یکپارچه مشتری/)
  const crm=await get(route+'/'+lead._id);assert.equal(crm.status,200);assert.match(await crm.text(),/پروژه نمونه/)
  user.permissions.projects='view';assert.equal((await post('/sw-admin/projects/add',payload)).status,403)
  delete user.permissions.invoices;const limited=await get('/sw-admin/clients/'+customer._id);assert.equal(limited.status,200);assert.doesNotMatch(await limited.text(),/صدور فاکتور|href="\/sw-admin\/invoices/)
})

test('pipeline, duplicate warning, follow-up history, task scoping and converted-state guard over HTTP',async t=>{
  const Task=require('../models/task.model')
  const user={_id:id(11),role:'editor',permissions:{prospects:'edit',clients:'view',projects:'view',tasks:'view'},accessVersion:0}
  const session={user:{id:user._id,name:'Tester',accessVersion:0}}
  const client={_id:id(12),name:'مشتری نمونه',isActive:true}
  const fields={firstName:'مشتری',lastName:'نمونه',phone:'09123456789',stage:'جدید',need:'فروشگاه',nextFollowUp:'2026-12-28'}
  let lead={_id:id(13),...fields,updatedAt:new Date(),createdAt:new Date(),reports:[]}
  const task={_id:id(14),project:id(15),title:'وظیفه مشتری',isDone:false,priority:'high'}
  t.mock.method(User,'findOne',()=>query(user))
  const notices=[]
  t.mock.method(require('../push'),'entity',async(...args)=>notices.push(args))
  t.mock.method(Prospect,'find',()=>query([lead]))
  t.mock.method(Prospect,'findById',()=>query(lead))
  t.mock.method(Prospect,'findOne',()=>query(lead))
  t.mock.method(Prospect,'countDocuments',async()=>1)
  t.mock.method(Prospect,'findOneAndUpdate',async(f,u)=>{assert.equal(f.updatedAt,lead.updatedAt);if(u.$push)lead.reports.push({...u.$push.reports,createdAt:new Date()});Object.assign(lead,u.$set);if(u.$unset?.nextFollowUp)delete lead.nextFollowUp;return lead})
  t.mock.method(Client,'findById',()=>query(client))
  t.mock.method(Project,'find',()=>query([])); t.mock.method(Project,'countDocuments',async()=>0)
  t.mock.method(Project,'distinct',async()=>[task.project])
  t.mock.method(Task,'find',scope=>{assert.equal(scope.assignedTo,user._id);assert.deepEqual(scope.project,{$in:[task.project]});return query([task])})
  t.mock.method(Task,'countDocuments',async()=>1)
  const app=express();app.set('view engine','ejs');app.use(express.urlencoded({extended:true}),(req,res,next)=>{
    req.session=session;Object.assign(res.locals,{themeColor:'#111111',lightThemeColor:'#fff',cspNonce:'test',origin:'https://example.test'});next()
  })
  app.use(require('../routes/prospects'),require('../routes/clients'));app.use(require('../middlewares/error'))
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base='http://127.0.0.1:'+server.address().port,route='/sw-admin/prospects'
  const get=path=>fetch(base+path,{redirect:'manual'})
  const post=(path,b)=>fetch(base+path,{method:'POST',redirect:'manual',body:new URLSearchParams(b)})
  const pipeline=await get(route+'?follow=overdue');assert.equal(pipeline.status,200);assert.match(await pipeline.text(),/وضعیت قیف فروش/)
  const form=await get(route+'/new');assert.equal(form.status,200);const token=(await form.text()).match(/name="token" value="([^"]+)"/)[1]
  const duplicate=await post(route,{...fields,token});assert.equal(duplicate.status,422);assert.match(await duplicate.text(),/confirmDuplicate/)
  const updated=await post(route+'/'+lead._id,{...fields,token,stage:'در حال مذاکره',nextFollowUp:'2027-01-03'});assert.equal(updated.status,303);assert.match(lead.reports[0].text,/مرحله:/);assert.match(lead.reports[0].text,/پیگیری بعدی:/);assert.equal(notices.length,1)
  lead.client=client._id;lead.stage='توافق شد';const invalid=await post(route+'/'+lead._id,{...fields,token,stage:'جدید'});assert.equal(invalid.status,422);assert.equal(lead.stage,'توافق شد')
  const dossier=await get('/sw-admin/clients/'+client._id);assert.equal(dossier.status,200);assert.match(await dossier.text(),/وظیفه مشتری/)
  delete user.permissions.tasks;const restricted=await get('/sw-admin/clients/'+client._id);assert.equal(restricted.status,200);assert.doesNotMatch(await restricted.text(),/وظیفه مشتری/)
})
