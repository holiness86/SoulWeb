const test=require('node:test')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {once}=require('node:events')
const mongoose=require('mongoose')
const {dateKey}=require('../controllers/crm')
const app=require('../server')
const User=require('../models/user.model')
const Expense=require('../models/expense.model')
test('personal withdrawals, repayments and reversals stay separate from expenses',{timeout:90000},async t=>{
 const dbName='soulweb_workflow_'+randomUUID().replaceAll('-','')
 await mongoose.connect('mongodb://127.0.0.1:27017',{dbName,serverSelectionTimeoutMS:5000})
 const password=randomUUID(), email='workflow@example.test'
 const admin=await User.create({name:'Workflow Admin',email,password})
 const server=app.listen(0,'127.0.0.1');await once(server,'listening')
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));try{await mongoose.connection.dropDatabase()}finally{await mongoose.disconnect()}})
 const base='http://127.0.0.1:'+server.address().port
 let cookie=''
 async function request(path,fields,expected=200) {
  const r=await fetch(base+path,{redirect:'manual',method:fields?'POST':'GET',headers:{cookie},body:fields&&new URLSearchParams(fields)})
  assert.equal(r.status,expected,path)
  if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
  return r
 }
 await request('/sw-admin/login',{email,password},302)
 async function token(path){const html=await (await request(path)).text();return html.match(/name="token" value="([^"]+)"/)[1]}
 const finance='/sw-admin/finance'
 const personal=finance+'/personal'
 const withdrawal={token:await token(personal),member:admin.id,kind:'withdraw',amount:'۱٬۰۰۰',date:'2020-01-01'}
 await request(personal,{...withdrawal,token:'bad'},403)
 await request(personal,{...withdrawal,amount:'-10'},400)
 await request(personal,withdrawal,303)
 await request(personal,{...withdrawal,kind:'repay',amount:'350',date:dateKey()},303)
 const ledger=await (await request(personal+'?member='+admin.id)).text()
 assert.match(ledger,/<strong>۶۵۰<\/strong>/)
 const repayment=await mongoose.model('PersonalTransaction').findOne({kind:'repay'})
 await request(personal+'/'+repayment.id+'/void',{token:withdrawal.token},303)
 assert.match(await (await request(personal)).text(),/<strong>۱٬۰۰۰<\/strong>/)
 assert.equal(await Expense.countDocuments(),0)
 const other=await User.create({name:'Other person',email:'other@example.test',password})
 await request(personal,{...withdrawal,member:other.id,amount:'900'},303)
 await User.deleteOne({_id:other.id})
 await request(personal,{...withdrawal,member:other.id,kind:'repay',amount:'200'},303)
 const history=await (await request(personal+'?member='+other.id)).text()
 assert.match(history,/Other person/)
 assert.match(history,/<strong>۷۰۰<\/strong>/)
 assert.match(history,/<strong>۱٬۰۰۰<\/strong>/)
})
