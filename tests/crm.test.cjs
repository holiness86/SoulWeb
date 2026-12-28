const test = require('node:test')
const assert = require('node:assert/strict')
const { dateKey, validDateKey } = require('../controllers/crm')
test('follow-up dates use Tehran calendar boundaries', () => {
  assert.equal(dateKey(new Date('2026-12-28T21:00:00Z')),'2026-12-29')
  assert.equal(validDateKey('2028-02-29'),true)
  assert.equal(validDateKey('2026-02-29'),false)
  assert.equal(validDateKey('2026-12-32'),false)
})
