const test=require('node:test')
const assert=require('node:assert/strict')
const ejs=require('ejs')
const path=require('node:path')
const root=path.join(__dirname,'..')
const locals={themeColor:'#111111',lightThemeColor:'#ffffff',cspNonce:'test',manageAccounts:true,readOnly:false,access:()=> 'edit',adminUser:{name:'Test',initials:'T',role:'admin',id:'test'},origin:'https://example.test'}
const render=(page,data)=>ejs.renderFile(path.join(root,'views/admin',page+'.ejs'),{...locals,...data})
test('personal ledger shows credits and hides write actions from viewers',async()=>{
 const html=await render('PersonalExpenses',{personal:'/sw-admin/finance/personal',readOnly:true,
  member:'1',people:[{id:'1',name:'Alex',withdrawn:50,repaid:100,balance:-50}],
  names:new Map([['1','Alex']]),page:1,more:false,entries:[{member:'1',occurredAt:new Date(),kind:'repay',amount:100,notes:'<test>'}]})
 assert.match(html,/بستانکار به مبلغ ۵۰/)
 assert.match(html,/&lt;test&gt;/)
 assert.doesNotMatch(html,/ثبت تراکنش|\/void/)
})
test('new finance, task and marketing views render actual data and workflows',async()=>{
 const finance=await render('Finance',{path:'/sw-admin/finance',range:{key:'1405/10'},token:'test',categories:{hosting:'هاست'},expenses:[{_id:'1',title:'هزینه تست',amount:500,occurredAt:new Date(),category:'hosting'}],revenue:1000,cost:500,net:500,receivables:{total:100,overdue:10}})
 assert.match(finance,/هزینه تست/);assert.match(finance,/\/sw-admin\/finance\/1\/void/)
 const recurring=await render('RecurringTasks',{path:'/sw-admin/tasks/recurring',token:'test',rules:[],assignees:[{_id:'1',name:'علی'}],performance:[]})
 assert.match(recurring,/علی/);assert.match(recurring,/name="frequency"/)
 const marketing=await render('Marketing',{items:[{title:'صفحه تست',views:10,leads:2}]})
 assert.match(marketing,/صفحه تست/);assert.match(marketing,/۲۰٪/)
 const sub=await render('Subscriptions',{path:'/sw-admin/finance/subscriptions',rows:[],clients:[],plans:[],token:'test',today:'2026-12-28'})
 assert.match(sub,/پیش نویس/);assert.match(sub,/name="plan"/)
})
