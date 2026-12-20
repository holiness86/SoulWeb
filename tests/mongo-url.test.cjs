const test = require('node:test')
const assert = require('node:assert/strict')
const mongoUrl = require('../mongo-url')

test('hosted startup requires a configured database even without NODE_ENV', () => {
  assert.throws(() => mongoUrl({}), /MONGO_URL/)
  assert.throws(() => mongoUrl({ NODE_ENV: 'production', MONGO_URL: ' ', npm_lifecycle_event: 'dev' }), /MONGO_URL/)
  assert.match(mongoUrl({ npm_lifecycle_event: 'dev' }), /127\.0\.0\.1/)
})

test('provider variables work with an empty MONGO_URL and explicit MONGO_URL wins', () => {
  const uri = 'mongodb://database:27017/SoulWeb'
  for (const key of ['MONGODB_URI', 'MONGODB_URL', 'MONGO_URI']) {
    const env = { NODE_ENV: 'production', MONGO_URL: ' ', [key]: uri }
    assert.equal(mongoUrl(env), uri)
    assert.equal(mongoUrl({ ...env, MONGO_URL: uri + '2' }), uri + '2')
  }
})
