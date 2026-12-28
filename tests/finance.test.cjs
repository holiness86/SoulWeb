const test=require('node:test')
const assert=require('node:assert/strict')
const {period,expenseFields}=require('../controllers/finance')
test('finance month boundaries use Tehran and Jalali months',()=>{
 const range=period('1405/10')
 assert.equal(range.start.toISOString(),'2026-12-21T20:30:00.000Z')
 assert.ok(range.end>range.start)
 assert.equal(period('1405/13'),null)
})
test('expenses reject invalid amounts and dates',()=>{
 const b={title:'Hosting',category:'hosting',amount:'1000',date:'2026-12-28'}
 assert.equal(expenseFields(b).amount,1000)
 assert.equal(expenseFields({...b,amount:'-1'}),null)
 assert.equal(expenseFields({...b,amount:'1.5'}),null)
 assert.equal(expenseFields({...b,date:'2026-02-30'}),null)
})
