const test=require('node:test')
const assert=require('node:assert/strict')
const { occurrence }=require('../controllers/recurring-tasks')
test('recurrence respects Tehran clock and occurrence deduplication',()=>{
 const rule={active:true,frequency:'daily',time:'08:00'}
 assert.equal(occurrence(rule,new Date('2026-12-28T04:29:00Z')),null)
 assert.equal(occurrence(rule,new Date('2026-12-28T04:30:00Z')),'2026-12-28')
 assert.equal(occurrence({...rule,lastOccurrence:'2026-12-28'},new Date('2026-12-28T04:30:00Z')),null)
 assert.equal(occurrence({...rule,frequency:'weekly',weekday:1},new Date('2026-12-28T05:00:00Z')),'2026-12-28')
 assert.equal(occurrence({...rule,frequency:'monthly',monthday:31},new Date('2027-02-28T05:00:00Z')),'2027-02-28')
})
test('new Jalali recurrence preserves legacy Gregorian rules and clamps short months',()=>{
 const rule={active:true,frequency:'monthlyJalali',monthday:7,time:'08:00'}
 assert.equal(occurrence(rule,new Date('2026-12-28T05:00:00Z')),'2026-12-28')
 assert.equal(occurrence(rule,new Date('2026-12-29T05:00:00Z')),null)
 assert.equal(occurrence({...rule,monthday:31},new Date('2027-01-20T05:00:00Z')),'2027-01-20')
 assert.equal(occurrence({...rule,frequency:'monthly',monthday:28},new Date('2026-12-28T05:00:00Z')),'2026-12-28')
})
test('recurring tasks attach to active projects, skip ended projects and isolate failed rules',async t=>{
 const {generate}=require('../controllers/recurring-tasks'),Rule=require('../models/recurringTask.model'),Task=require('../models/task.model'),User=require('../models/user.model'),Project=require('../models/project.model'),push=require('../push')
 const query=value=>({lean:async()=>value})
 const rules=[{_id:'bad',title:'خطا',frequency:'daily',time:'08:00',active:true,assignedTo:'member'},{_id:'good',title:'پروژه فعال',frequency:'daily',time:'08:00',active:true,assignedTo:'member',project:'active'},{_id:'closed',title:'پروژه پایان یافته',frequency:'daily',time:'08:00',active:true,assignedTo:'member',project:'closed'}]
 t.mock.method(Rule,'find',()=>query(rules));t.mock.method(User,'exists',async()=>({}));t.mock.method(Project,'exists',async f=>f._id==='active'?{}:null)
 let inserted=[],pushed=0
 t.mock.method(Task,'updateOne',async(f,u)=>{if(f.recurringTask==='bad')throw Error('fixture failure');inserted.push(u.$setOnInsert);return {upsertedCount:1}})
 t.mock.method(Task,'findOne',async()=>({_id:'fixture'}))
 t.mock.method(Rule,'updateOne',async(f,u)=>{rules.find(r=>r._id===f._id).lastOccurrence=u.$set.lastOccurrence;return{matchedCount:1}})
 t.mock.method(push,'task',async()=>{pushed++});t.mock.method(console,'warn',()=>{})
 await generate(new Date('2026-12-28T05:00:00Z'));await generate(new Date('2026-12-28T06:00:00Z'))
 assert.equal(inserted.length,1);assert.equal(inserted[0].project,'active');assert.equal(inserted[0].occurrenceDate,'2026-12-28');assert.equal(pushed,1)
})
