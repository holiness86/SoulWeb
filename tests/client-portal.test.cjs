const {test}=require('node:test'),assert=require('node:assert/strict'),{once}=require('node:events')
const express=require('express'),session=require('express-session'),mongoose=require('mongoose')
const portal=require('../controllers/client-portal')
const User=require('../models/user.model'),Activity=require('../models/activity.model'),push=require('../push'),ticketAccess=require('../controllers/ticket-access')
const id=n=>String(n).padStart(24,'0'),date=new Date('2026-12-28T12:00:00Z')
const same=(a,b)=>String(a)===String(b)
function match(row,f){
 return Object.entries(f).every(([k,v])=>{
  const a=row[k];if(v&&typeof v==='object'&&!(v instanceof Date)&&!(v instanceof mongoose.Types.ObjectId)){
   if('$in' in v)return v.$in.some(x=>same(a,x))
   if('$gt' in v)return new Date(a)>new Date(v.$gt)
   if('$type' in v)return typeof a===v.$type
  }
  return same(a,v)
 })
}
const clone=v=>v==null?v:structuredClone(v)
function query(value){return{select(){return this},sort(){return this},skip(n){if(Array.isArray(value))value=value.slice(n);return this},limit(n){if(Array.isArray(value))value=value.slice(0,n);return this},lean:async()=>clone(value)}}
function patch(r,u){Object.assign(r,u.$set||{});for(const [k,v] of Object.entries(u.$inc||{}))r[k]=(r[k]||0)+v;for(const k of Object.keys(u.$unset||{}))delete r[k];for(const [k,v] of Object.entries(u.$push||{}))(r[k]||=[]).push(v)}
function mockModel(t,Model,rows){
 t.mock.method(Model,'find',f=>query(rows.filter(r=>match(r,f))))
 t.mock.method(Model,'findOne',f=>query(rows.find(r=>match(r,f))))
 t.mock.method(Model,'findById',v=>query(rows.find(r=>same(r._id,v))))
 t.mock.method(Model,'countDocuments',async f=>rows.filter(r=>match(r,f)).length)
 t.mock.method(Model,'updateOne',async(f,u)=>{const row=rows.find(r=>match(r,f));if(!row)return {matchedCount:0};patch(row,u);return {matchedCount:1}})
 t.mock.method(Model,'findOneAndUpdate',(f,u,o)=>{let row=rows.find(r=>match(r,f));if(!row&&o?.upsert){row={...f};rows.push(row)}if(row)patch(row,u);return query(row)})
}
test('client portal requires owner-issued one-use activation, rejects cross-client reads/writes and revokes sessions',async t=>{
 const c1={_id:id(1),name:'مشتری اول',email:'one@example.test',isActive:true,updatedAt:date,notes:'SECRET_CRM'},c2={_id:id(2),name:'مشتری دوم',email:'two@example.test',isActive:true,updatedAt:date}
 const accounts=[]
 const projects=[{_id:id(11),client:c1._id,title:'پروژه خودم',status:'active',progress:45,description:'SECRET_INTERNAL',clientUpdate:'گزارش قابل مشاهده',clientUpdateFor:c1._id},{_id:id(12),client:c2._id,title:'SECRET_OTHER_PROJECT',status:'active'},{_id:id(13),client:c1._id,title:'پروژه منتقل شده',status:'active',clientUpdate:'SECRET_PREVIOUS_CLIENT',clientUpdateFor:c2._id}]
 const invoices=[{_id:id(21),client:c1._id,project:projects[0]._id,invoiceNumber:'INV-OWN',status:'sent',total:5000,notes:'SECRET_INVOICE_NOTE',items:[{description:'خدمت واقعی',quantity:1,unitPrice:5000,total:5000}]},{_id:id(22),client:c2._id,invoiceNumber:'SECRET_OTHER_INV',status:'paid',total:9999},{_id:id(23),client:c1._id,invoiceNumber:'SECRET_DRAFT',status:'draft',total:9999}]
 const tickets=[{_id:id(31),client:c1._id,portalClient:c1._id,portalVisible:true,ticketNo:'TCK-OWN',subject:'گفتگوی خودم',status:'pending',department:'technical',messages:[{sender:'admin',body:'پاسخ تیم',attachments:[{fileUrl:'SECRET_FILE'}]}]},{_id:id(32),client:c1._id,portalVisible:false,subject:'SECRET_OLD_TICKET',status:'open',messages:[{sender:'admin',body:'SECRET_OLD_MSG'}]},{_id:id(33),client:c2._id,portalVisible:true,portalClient:c2._id,subject:'SECRET_OTHER_TICKET',status:'open',messages:[]},{_id:id(34),client:c1._id,portalVisible:true,portalClient:c2._id,subject:'SECRET_TRANSFERRED',status:'open',messages:[]}]
 const subscriptions=[{_id:id(40),client:c1._id,active:true,title:'پشتیبانی ماهانه',amount:3000,period:'monthly',nextRenewal:'2027-01-01'}]
 for(const [Model,rows] of [[portal.Client,[c1,c2]],[portal.Account,accounts],[portal.Project,projects],[portal.Invoice,invoices],[portal.Ticket,tickets],[portal.Subscription,subscriptions]])mockModel(t,Model,rows)
 t.mock.method(portal.Invoice,'aggregate',async pipeline=>{assert.equal(String(pipeline[0].$match.client),c1._id);return [{_id:'sent',sum:5000}]})
 t.mock.method(portal.Ticket,'create',async fields=>{const row={...fields,_id:id(50),ticketNo:'TCK-NEW',createdAt:date,updatedAt:date};tickets.push(row);return row})
 const member={role:'admin',permissions:{clients:'edit'},accessVersion:0}
 t.mock.method(User,'findOne',()=>query(member));t.mock.method(ticketAccess,'responsible',async()=>id(90));t.mock.method(push,'ticket',async()=>{});t.mock.method(Activity,'create',async()=>{})
 const app=express();app.set('view engine','ejs');app.use(express.urlencoded({extended:true}),session({secret:'local-test-only',resave:false,saveUninitialized:false}),require('../middlewares/flash'))
 app.get('/__test/admin',(req,res)=>{req.session.user={id:id(99),name:'مدیر',role:'admin',accessVersion:0};res.sendStatus(200)})
 app.use(require('../routes/client-portal'),require('../middlewares/error'))
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)))
 const url='http://127.0.0.1:'+server.address().port,base='/clients/portal',admin='/sw-admin/clients/'+c1._id+'/portal'
 function jar(){let cookie='';return async(p,b)=>{const r=await fetch(url+p,{redirect:'manual',...(b?{method:'POST',body:new URLSearchParams(b)}:{}),headers:{cookie}});const set=r.headers.get('set-cookie');if(set)cookie=set.split(';')[0];return {status:r.status,location:r.headers.get('location'),body:await r.text(),cookie,headers:r.headers}}}
 const adminGet=jar(),clientGet=jar(),otherGet=jar()
 const csrf=html=>html.match(/name="_csrf" value="([^"]+)"/)?.[1]
 assert.equal((await clientGet(base+'/projects')).status,303)
 assert.equal((await clientGet(admin)).status,302)
 await adminGet('/__test/admin')
 let res=await adminGet(admin);assert.equal(res.status,200);const adminToken=csrf(res.body);assert(adminToken);assert.doesNotMatch(res.body,/SECRET_CRM/)
 member.role='editor';assert.equal((await adminGet(admin+'/invite',{_csrf:adminToken})).status,403);member.role='admin'
 assert.equal((await adminGet(admin+'/invite',{_csrf:'bad'})).status,403)
 res=await adminGet(admin+'/invite',{_csrf:adminToken});assert.equal(res.status,200);const code=res.body.match(/readonly dir="ltr" value="([-_a-zA-Z0-9]{32})"/)?.[1];assert(code);assert.equal(accounts[0].activationHash,portal.hash(code));assert.notEqual(accounts[0].activationHash,code)
 const activation=await clientGet(base+'/activate');assert.equal(activation.status,200)
 const initialCookie=activation.cookie,password='A-strong-secret-1'
 assert.equal((await clientGet(base+'/activate',{_csrf:csrf(activation.body),code,email:c2.email,password,confirmPassword:password})).status,400)
 res=await clientGet(base+'/activate',{_csrf:csrf(activation.body),code,email:c1.email,password,confirmPassword:password});assert.equal(res.status,303);assert.notEqual(res.cookie,initialCookie);assert.equal(accounts[0].activationHash,undefined);assert.notEqual(accounts[0].passwordHash,password)
 const replay=await otherGet(base+'/activate');assert.equal((await otherGet(base+'/activate',{_csrf:csrf(replay.body),code,email:c1.email,password,confirmPassword:password})).status,400)
 const dash=await clientGet(base);assert.equal(dash.status,200);assert.match(dash.body,/پروژه خودم/);assert.match(dash.body,/INV-OWN/);assert.match(dash.body,/پشتیبانی ماهانه/);assert.doesNotMatch(dash.body,/SECRET_/);assert.match(dash.headers.get('cache-control'),/no-store/);let clientToken=csrf(dash.body)
 for(const [path,secret] of [[base+'/projects/'+projects[1]._id,'SECRET_OTHER_PROJECT'],[base+'/invoices/'+invoices[1]._id,'SECRET_OTHER_INV'],[base+'/invoices/'+invoices[2]._id,'SECRET_DRAFT'],[base+'/tickets/'+tickets[1]._id,'SECRET_OLD_TICKET'],[base+'/tickets/'+tickets[2]._id,'SECRET_OTHER_TICKET'],[base+'/tickets/'+tickets[3]._id,'SECRET_TRANSFERRED']]){const result=await clientGet(path);assert.equal(result.status,404,path);assert.doesNotMatch(result.body,new RegExp(secret))}
 const project=await clientGet(base+'/projects/'+projects[0]._id);assert.equal(project.status,200);assert.match(project.body,/گزارش قابل مشاهده/);assert.doesNotMatch(project.body,/SECRET_INTERNAL/)
 assert.doesNotMatch((await clientGet(base+'/projects/'+projects[2]._id)).body,/SECRET_PREVIOUS_CLIENT/)
 const invoice=await clientGet(base+'/invoices/'+invoices[0]._id);assert.equal(invoice.status,200);assert.match(invoice.body,/خدمت واقعی/);assert.doesNotMatch(invoice.body,/SECRET_INVOICE_NOTE/)
 assert.doesNotMatch((await clientGet(base+'/tickets/'+tickets[0]._id)).body,/SECRET_FILE/)
 assert.equal((await clientGet(base+'/tickets/'+tickets[2]._id+'/reply',{_csrf:clientToken,body:'Unauthorized'})).status,404)
 assert.equal((await clientGet(base+'/tickets/'+tickets[0]._id+'/reply',{_csrf:'bad',body:'Bad token'})).status,403)
 assert.equal((await clientGet(base+'/tickets/'+tickets[0]._id+'/reply',{_csrf:clientToken,body:'پاسخ مشتری'})).status,303);assert.equal(tickets[0].messages.at(-1).body,'پاسخ مشتری');assert.equal(tickets[0].status,'open')
 assert.equal((await clientGet(base+'/tickets',{_csrf:clientToken,client:c2._id,project:projects[0]._id,subject:'درخواست مشتری اول',department:'technical',body:'متن درخواست'})).status,303);assert.equal(tickets.at(-1).client,c1._id);assert.equal(tickets.at(-1).portalClient,c1._id);assert.equal(tickets.at(-1).project,projects[0]._id)
 assert.equal((await clientGet(base+'/tickets',{_csrf:clientToken,project:projects[1]._id,subject:'Bad',department:'technical',body:'Bad'})).status,404)
 assert.equal((await adminGet(admin+'/tickets/'+tickets[1]._id,{_csrf:adminToken,visibility:'show'})).status,303)
 assert.match((await clientGet(base+'/tickets/'+tickets[1]._id)).body,/SECRET_OLD_MSG/)
 assert.equal((await adminGet(admin+'/tickets/'+tickets[2]._id,{_csrf:adminToken,visibility:'show'})).status,404)
 const secondLogin=await otherGet(base+'/login')
 assert.equal((await otherGet(base+'/login',{_csrf:csrf(secondLogin.body),email:c1.email,password})).status,303)
 assert.equal((await otherGet(base)).status,200)
 const changed='A-replacement-secret-2'
 assert.equal((await clientGet(base+'/account/password',{_csrf:clientToken,currentPassword:password,password:changed,confirmPassword:changed})).status,303)
 const accountPage=await clientGet(base+'/account');assert.match(accountPage.body,/رمز عبور تغییر کرد/);clientToken=csrf(accountPage.body)
 assert.equal((await otherGet(base)).status,303)
 const oldLogin=await otherGet(base+'/login');assert.equal((await otherGet(base+'/login',{_csrf:csrf(oldLogin.body),email:c1.email,password})).status,401)
 assert.equal((await adminGet(admin+'/disable',{_csrf:adminToken})).status,303);assert.equal((await clientGet(base)).status,303)
 const login=await clientGet(base+'/login');assert.equal((await clientGet(base+'/login',{_csrf:csrf(login.body),email:c1.email,password:changed})).status,401)
})
