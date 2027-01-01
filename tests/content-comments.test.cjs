const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const ejs=require('ejs')
const express=require('express')
const {once}=require('node:events')
const mongoose=require('mongoose')
const { Comment, normalizeInput, publicView, token }=require('../controllers/content-comments')
const Blog=require('../models/blogPost.model')
const Portfolio=require('../models/portfolio.model')
const User=require('../models/user.model')
const Activity=require('../models/activity.model')
const Ticket=require('../models/Ticket.model')
const id=n=>String(n).padStart(24,'0')
const query=row=>({select(){return this},sort(){return this},skip(){return this},limit(){return this},lean:async()=>row})
const baseLocals={ themeColor:'#111111',lightThemeColor:'#fff',origin:'https://soulweb.ir',cspNonce:'test',siteSetting:{siteName:'سل وب'},services:[] }

test('content comment validation rejects spam and malformed data with deterministic duplicate fingerprint',()=>{
 const input=normalizeInput({authorName:' علی ',text:' متن نظر معتبر '})
 assert.equal(input.authorName,'علی');assert.equal(input.text,'متن نظر معتبر')
 assert.equal(input.fingerprint,normalizeInput({authorName:'علی',text:'متن  نظر معتبر'}).fingerprint)
 for(const x of [{authorName:['علی'],text:'متن معتبر'},{authorName:'علی',text:'hi'},{authorName:'علی',text:'x'.repeat(1501)},{authorName:'علی',text:'example https://example.com'},{authorName:'علی',text:'متن معتبر',website:'bot'},{authorName:'نظر\u202e',text:'متن معتبر'}]) assert.equal(normalizeInput(x),null)
 const doc=new Comment({targetType:'blog',targetId:id(1),targetTitle:'مقاله',...input})
 assert.equal(doc.status,'pending');assert.equal(doc.validateSync(),undefined)
 assert.equal(Comment.schema.indexes().some(([fields,options])=>fields.fingerprint===1&&options.unique),true)
})
test('actual submission route requires CSRF and published targets, prevents duplicates and keeps moderation pending',async t=>{
 let visible=true,rows=[],activity=0
 const target={_id:id(2),slug:'test',title:'مقاله'}
 t.mock.method(Blog,'findOne',f=>{assert.equal(f.status,'published');return query(visible?target:null)})
 t.mock.method(Portfolio,'findOne',f=>{assert.equal(f.isPublished,true);return query(null)})
 t.mock.method(Comment,'findOneAndUpdate',async (f,u,opts)=>{
  assert(opts.upsert&&opts.runValidators&&opts.includeResultMetadata)
  const old=rows.find(row=>row.fingerprint===f.fingerprint)
  if(old)return {lastErrorObject:{updatedExisting:true},value:old}
  const doc={_id:id(3),...u.$setOnInsert};rows.push(doc)
  return {lastErrorObject:{updatedExisting:false},value:doc}
 })
 t.mock.method(Activity,'create',async()=>{activity++})
 const push=require('../push')
 if(push.comment)t.mock.method(push,'comment',async()=>{})
 const session={}
 const app=express();app.use(express.urlencoded({extended:true}),(req,res,next)=>{req.session=session;next()},require('../middlewares/security').securityHeaders,require('../routes/content-comments'))
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)))
 const base='http://127.0.0.1:'+server.address().port
 const csrf=token({session})
 const send=(route,body,headers={})=>fetch(base+route,{method:'POST',redirect:'manual',body:new URLSearchParams(body),headers})
 const content={privacyConsent:'privacy-v1',authorName:'علی',text:'محتوای مفید و کاربردی',_csrf:csrf}
 assert.equal((await send('/blog/test/comments',{...content,_csrf:'wrong'})).status,403)
 assert.equal((await send('/blog/test/comments',content,{origin:'https://bad.example'})).status,403)
 visible=false;assert.equal((await send('/blog/test/comments',content)).status,404);visible=true
 assert.equal((await send('/portfolio/test/comments',content)).status,404)
 const saved=await send('/blog/test/comments',content);assert.equal(saved.status,303);assert.equal(saved.headers.get('location'),'/blog/test#comments')
 assert.equal(rows.length,1);assert.equal(rows[0].status,'pending');assert.equal(rows[0].authorEmail,undefined);assert.equal(activity,1)
 assert.equal((await send('/blog/test/comments',content)).status,303);assert.equal(rows.length,1);assert.equal(activity,1)
 // Public display strictly selects approved comments, bounded public fields and escaped text.
 t.mock.method(Comment,'countDocuments',async f=>{assert.equal(f.status,'approved');return 1})
 const approved={authorName:'<script>bad</script>',text:'<img src=x onerror=alert(1)>',createdAt:new Date()}
 t.mock.method(Comment,'find',f=>{assert.deepEqual(f,{targetType:'blog',targetId:target._id,status:'approved'});return {...query([approved]),select(fields){assert.equal(fields,'authorName text createdAt');return this}}})
 const view=await publicView({session,method:'GET',query:{}},{set(k,v){assert.equal(k,'Cache-Control');assert.equal(v,'private, no-store')}},'blog',target)
 assert.equal(view.total,1);assert.equal(view.feedback.success,true);assert.equal(session.contentCommentFeedback,undefined)
 const html=await ejs.renderFile(path.join(__dirname,'../views/partials/content-comments.ejs'),{commentView:view})
 assert.match(html,/&lt;script&gt;bad/);assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/<script>bad<\/script>/)
 assert.match(html,/name="_csrf"/);assert.match(html,/پس از بررسی/)
})
test('moderation screen has review permission checks, CSRF, safe transitions and published target links',async t=>{
 let role='editor',permissions={blog:'edit'},current='pending'
 const target={_id:id(4),slug:'article',title:'عنوان مقاله'}
 const comment={_id:id(5),targetType:'blog',targetId:target._id,targetTitle:target.title,authorName:'مخاطب',text:'پیشنهاد خوب',createdAt:new Date()}
 t.mock.method(User,'findOne',()=>query({role,permissions,accessVersion:0}))
 t.mock.method(Ticket,'countDocuments',async()=>0)
 t.mock.method(Comment,'countDocuments',async()=>1)
 t.mock.method(Comment,'find',()=>query([{...comment,status:current}]))
 t.mock.method(Blog,'find',f=>{assert.equal(f.status,'published');return query([target])})
 t.mock.method(Comment,'findOneAndUpdate',async (f,u)=>{assert.equal(f.status,current);current=u.$set.status;return comment})
 let removed=false
 t.mock.method(Comment,'deleteOne',async f=>{assert.equal(f.status,'rejected');removed=current==='rejected';return {deletedCount:removed?1:0}})
 const session={user:{id:id(7),name:'مدیر',accessVersion:0}}
 const app=express();app.set('view engine','ejs');app.set('views',path.join(__dirname,'../views'))
 app.use(express.urlencoded({extended:true}),(req,res,next)=>{req.session=session;Object.assign(res.locals,baseLocals);next()},require('../middlewares/flash'),require('../routes/content-comments'))
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)))
 const base='http://127.0.0.1:'+server.address().port+'/sw-admin/reviews/comments'
 const get=()=>fetch(base)
 const post=(route,fields)=>fetch(base+route,{method:'POST',redirect:'manual',body:new URLSearchParams(fields)})
 assert.equal((await get()).status,403)
 permissions={reviews:'view'}
 let result=await get();assert.equal(result.status,200);let html=await result.text()
 assert.match(html,/پیشنهاد خوب/);assert.match(html,/\/blog\/article#comments/);assert.doesNotMatch(html,/تأیید و انتشار/)
 assert.equal((await post('/'+comment._id+'/status',{_csrf:session.adminCommentCsrf,current:'pending',status:'approved'})).status,403)
 permissions={reviews:'edit'}
 result=await get();assert.equal(result.status,200);html=await result.text();assert.match(html,/تأیید و انتشار/);assert.match(html,/نظرات مشتریان/)
 assert.equal((await post('/'+comment._id+'/status',{_csrf:'wrong',current:'pending',status:'approved'})).status,403)
 assert.equal((await post('/'+comment._id+'/status',{_csrf:session.adminCommentCsrf,current:'pending',status:'approved'})).status,303);assert.equal(current,'approved')
 assert.equal((await post('/'+comment._id+'/delete',{_csrf:session.adminCommentCsrf})).status,303);assert.equal(removed,false)
 assert.equal((await post('/'+comment._id+'/status',{_csrf:session.adminCommentCsrf,current:'approved',status:'rejected'})).status,303);assert.equal(current,'rejected')
 assert.equal((await post('/'+comment._id+'/delete',{_csrf:session.adminCommentCsrf})).status,303);assert.equal(removed,true)
})
