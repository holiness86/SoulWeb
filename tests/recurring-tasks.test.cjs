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
