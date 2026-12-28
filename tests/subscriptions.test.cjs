const test=require('node:test')
const assert=require('node:assert/strict')
const {renewalAnchor,nextRenewal}=require('../controllers/subscriptions')
test('subscription renewals preserve Jalali billing day',()=>{
 const start='2026-12-28'
 assert.equal(renewalAnchor(start),7)
 assert.equal(nextRenewal(start,'monthly',7),'2027-01-27')
 assert.equal(nextRenewal(start,'yearly',7),'2027-12-28')
 assert.equal(nextRenewal('2026-02-30','monthly',7),null)
})
