const test = require('node:test')
const assert = require('node:assert/strict')
const { securityHeaders, throttle } = require('../middlewares/security')

function run(handler, { method = 'POST', ip = '127.0.0.1', headers = {} } = {}) {
  const sent = {}
  const request = { method, ip, protocol: 'https', get: key => key === 'host' ? 'example.test' : headers[key] }
  const response = {
    set(name, value) { if (typeof name === 'object') Object.assign(sent, name); else sent[name] = value; return this },
    status(code) { sent.status = code; return this },
    send() { return this },
    sendStatus(code) { sent.status = code; return this }
  }
  handler(request, response, () => { sent.next = true })
  return sent
}

test('blocks explicit foreign origins on writes and applies browser headers', () => {
  assert.equal(run(securityHeaders, {method:'GET'})['X-Frame-Options'], 'DENY')
  assert.equal(run(securityHeaders, {headers:{origin:'https://example.test'}}).next,true)
  assert.equal(run(securityHeaders, {headers:{origin:'https://invalid.example'}}).status,403)
  assert.equal(run(securityHeaders, {headers:{'sec-fetch-site':'cross-site'}}).status,403)
  assert.equal(run(securityHeaders, {headers:{origin:'null'}}).status,403)
})

test('limits writes and resets the window', () => {
  let now = 0
  const middleware = throttle({limit:2, windowMs:1000, clock:()=>now})
  assert.equal(run(middleware).next,true)
  assert.equal(run(middleware).next,true)
  const blocked = run(middleware)
  assert.equal(blocked.status,429)
  assert.equal(blocked['Retry-After'],'1')
  assert.equal(run(middleware,{ip:'127.0.0.2'}).next,true)
  now = 1001
  assert.equal(run(middleware).next,true)
})
