const test = require('node:test')
const assert = require('node:assert/strict')
const { dateKey, validDateKey } = require('../controllers/crm')
test('follow-up dates use Tehran calendar boundaries', () => {
  assert.equal(dateKey(new Date('2026-12-28T21:00:00Z')),'2026-12-29')
  assert.equal(validDateKey('2028-02-29'),true)
  assert.equal(validDateKey('2026-02-29'),false)
  assert.equal(validDateKey('2026-12-32'),false)
})

test('follow-up queues distinguish overdue, today and unscheduled without closed records',()=>{
  const {followUpFilter,followUpState}=require('../controllers/crm'),today='2026-12-29'
  assert.deepEqual(followUpFilter('overdue',today),{client:null,stage:{$nin:['توافق شد','عدم همکاری']},nextFollowUp:{$gt:'',$lt:today}})
  assert.equal(followUpState({stage:'جدید',nextFollowUp:'2026-12-28'},today).tone,'danger')
  assert.equal(followUpState({stage:'جدید',nextFollowUp:today},today).tone,'warn')
  assert.equal(followUpState({stage:'توافق شد',nextFollowUp:'2026-12-28'},today).text,'آماده تبدیل به مشتری')
  assert.equal(followUpState({stage:'جدید'},today).text,'بدون برنامه پیگیری')
  assert.equal(followUpState({client:'1',stage:'جدید'},today).text,'مشتری ثبت شده')
})
