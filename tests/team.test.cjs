const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const app = require('../server')
const User = require('../models/user.model')
const Team = require('../models/teamMember.model')
const migrate = require('../migrations/team-members')

// Opt in with TEAM_TEST_MONGO_URL. All writes use a new disposable database.
test('team migration, access control, member forms and public rendering', { skip: !process.env.TEAM_TEST_MONGO_URL }, async t => {
  const dbName = 'soulweb_team_test_' + randomUUID().replaceAll('-', '')
  await mongoose.connect(process.env.TEAM_TEST_MONGO_URL, { dbName, serverSelectionTimeoutMS: 5000 })
  t.after(async () => {
    try { await mongoose.connection.db.dropDatabase() } finally { await mongoose.disconnect() }
  })
  const password = randomUUID()
  const admin = await User.create({ name: 'Private Admin', email: 'admin@example.test', password, avatar: '/example.png' })
  const editor = await User.create({ name: 'Private Editor', email: 'editor@example.test', role: 'editor', password })
  await Promise.all([migrate(), migrate()])
  const profiles = await Team.ordered().lean()
  assert.deepEqual(profiles.map(p => p.name), ['علی شبانی', 'عرشیا رضادوست', admin.name, editor.name])
  assert.equal(profiles[0].contacts[1].icon, 'github')
  assert.equal(profiles[2].image, admin.avatar)
  assert.deepEqual(profiles[2].account, { email: admin.email, role: admin.role, isActive: true, joinedAt: admin.createdAt })
  assert.equal(profiles[2].published, false)

  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + server.address().port
  const request = (path, cookie, fields) => fetch(origin + path, {
    redirect: 'manual', headers: cookie ? { cookie } : {},
    method: fields ? 'POST' : 'GET', body: fields && new URLSearchParams(fields)
  })
  const login = async email => {
    const response = await request('/sw-admin/login', '', { email, password })
    assert.equal(response.status, 302)
    return response.headers.get('set-cookie').split(';')[0]
  }
  const base = '/sw-admin/team'
  assert.equal((await request(base)).headers.get('location'), '/sw-admin/login')
  let editorCookie = await login(editor.email)
  assert.equal((await request(base, editorCookie)).status, 403)
  assert.equal((await request(base, editorCookie, {})).status, 403)
  const cookie = await login(admin.email)
  assert.equal((await request(base, cookie, {})).status, 403)
  const html = async path => {
    const response = await request(path, cookie)
    assert.equal(response.status, 200, path)
    return response.text()
  }
  const form = await html(base + '/new')
  const token = form.match(/name="token" value="([^"]+)"/)[1]
  assert.match(await html(base), /Private Editor/)
  assert.doesNotMatch(await html('/about'), /Private Admin|Private Editor|admin@example.test/)
  assert.doesNotMatch(await html('/sw-admin/settings'), /data-tab="team"/)
  assert.equal((await request('/sw-admin/settings?tab=team', cookie)).headers.get('location'), base)
  const fields = { token, name: 'New Member', position: 'Developer', bio: 'A short <bio>', order: '0',
    image: '/assets/images/Logo/SoulWeb.png', published: 'on' }
  const rows = [
    ['skills[]', 'CSS'], ['skills[]', 'JS'],
    ['contactTitle[]', 'Email'], ['contactIcon[]', 'envelope'], ['contactValue[]', 'team@example.test'],
    ['contactTitle[]', 'Handle'], ['contactIcon[]', 'telegram'], ['contactValue[]', '@team']
  ]
  assert.equal((await request(base, cookie, { ...fields, name: '' })).status, 422)
  assert.equal((await request(base, cookie, { ...fields, image: 'javascript:bad' })).status, 422)
  const invalid = rows.map(([key, val]) => [key, key === 'contactValue[]' ? 'javascript:bad' : val])
  assert.equal((await request(base, cookie, [...Object.entries(fields), ...invalid])).status, 422)
  assert.equal((await request(base, cookie, [...Object.entries(fields), ...rows])).status, 303)
  const created = await Team.findOne({ name: fields.name })
  assert.deepEqual(created.skills.slice(), ['CSS', 'JS'])
  const about = await html('/about')
  for (const value of ['New Member', '&lt;bio&gt;', 'CSS', 'JS', 'href="mailto:team@example.test"', '@team', fields.image]) assert.ok(about.includes(value), value)
  const path = base + '/' + created.id
  assert.match(await html(path + '/edit'), /value="@team"/)
  assert.equal((await request(path + '/update', cookie, { ...fields, name: 'Edited Member', image: '', order: '9' })).status, 303)
  const edited = await Team.findById(created.id).lean()
  assert.equal(edited.image, fields.image)
  assert.deepEqual([edited.skills, edited.contacts], [[], []])
  assert.match(await html('/about'), /Edited Member/)
  assert.equal((await request(path + '/delete', cookie, { token })).status, 303)
  assert.equal((await request(path + '/edit', cookie)).status, 404)
  assert.doesNotMatch(await html('/about'), /Edited Member/)

  // Simulate retry after an interrupted import with already-written rows.
  const founderPath = base + '/' + profiles[0]._id
  assert.equal((await request(founderPath + '/delete', cookie, { token })).status, 303)
  await mongoose.connection.collection('migrations').deleteOne({ _id: 'team-members-v1' })
  await migrate()
  assert.equal((await Team.ordered()).length, 3)
  assert.doesNotMatch(await html('/about'), /علی شبانی/)
  assert.equal(await User.countDocuments(), 2)

  const settings = await html('/sw-admin/settings?tab=accounts')
  const accountToken = settings.match(/action="\/sw-admin\/settings\/accounts"[\s\S]*?name="token" value="([^"]+)"/)[1]
  const create = await request('/sw-admin/settings/accounts', cookie, {
    token: accountToken, name: 'Limited member', email: 'limited@example.test', password,
    'permissions[tasks]': 'view', 'permissions[team]': 'edit'
  })
  assert.match(create.headers.get('location'), /success=/)
  const limited = await login('limited@example.test')
  assert.equal((await request('/sw-admin/', limited)).headers.get('location'), '/sw-admin/tasks')
  assert.equal((await request('/sw-admin/tasks', limited)).status, 200)
  assert.equal((await request('/sw-admin/tasks', limited, {})).status, 403)
  assert.equal((await request('/sw-admin/settings', limited)).status, 200)
  assert.equal((await request('/sw-admin/settings?tab=general', limited)).status, 403)
  assert.equal((await request('/sw-admin/settings', limited, {siteName:'Not allowed'})).status, 403)
  const newPassword=randomUUID()
  const passwordChange=await request('/sw-admin/settings/password',limited,{currentPassword:password,newPassword})
  assert.equal(passwordChange.status,200)
  const passwordCheck=await request('/sw-admin/login','',{email:'limited@example.test',password:newPassword})
  assert.equal(passwordCheck.status,302)
  assert.equal((await request(base + '/new', limited)).status, 200)

  const leads = '/sw-admin/prospects'
  assert.equal((await request(leads, limited)).status, 403)
  const accounts = '/sw-admin/settings/accounts'
  const access = accounts + '/' + editor.id + '/access'
  await request(accounts, cookie, { token: accountToken, role: 'admin', name: 'New Admin', email: 'new@example.test', password })
  const second = await login('new@example.test')
  assert.match(await (await request('/sw-admin/settings', second)).text(), /tab-accounts/)
  assert.equal((await request(access, limited, { token: accountToken, role: 'admin' })).status, 403)
  await request(access, cookie, { token: accountToken, role: 'admin' })
  assert.equal((await request('/sw-admin/settings', editorCookie)).headers.get('location'), '/sw-admin/login')
  editorCookie = await login(editor.email)
  assert.equal((await request('/sw-admin/settings', editorCookie)).status, 200)
  const leadToken = (await html(leads + '/new')).match(/name="token" value="([^"]+)"/)[1]
  const data = { firstName: 'علی', lastName: 'مهر', phone: '۰۹۱۲۱۲۳۴۵۶۷', company: 'Sample', stage: 'جدید', token: leadToken }
  assert.equal((await request(leads, cookie, { ...data, phone: 'abc' })).status, 422)
  const leadCreated = await request(leads, cookie, { ...data, report: 'اولین تماس' })
  assert.equal(leadCreated.status, 303)
  const file = leadCreated.headers.get('location')
  assert.equal((await request(file, cookie, { ...data, stage: 'توافق شد', report: 'قرارداد' })).status, 303)
  assert.match(await html(file), /قرارداد[\s\S]*اولین تماس/)
  assert.match(await html(leads + '?q=علی%20مهر'), /09121234567/)
  assert.match(await html(leads + '?q=۰۹۱۲'), /Sample/)
  const Client = require('../models/client.model')
  const Prospect = require('../models/prospect.model')
  await Client.init()
  assert.equal((await request(file + '/convert', cookie, { token: leadToken })).status, 303)
  assert.equal((await request(file + '/convert', cookie, { token: leadToken })).status, 303)
  const converted = await Prospect.findById(file.split('/').pop())
  assert.ok(converted.client)
  assert.equal(await Client.countDocuments({sourceProspect:converted._id}),1)
  assert.match(await html(file), /تبدیل شده به مشتری/)

  await request(accounts + '/' + editor.id + '/update', cookie, { token: accountToken, name: editor.name, email: editor.email, role: 'editor', 'permissions[prospects]': 'view' })
  editorCookie = await login(editor.email)
  assert.equal((await request(file, editorCookie)).status, 200)
  assert.equal((await request(file, editorCookie, data)).status, 403)
  assert.equal((await request('/sw-admin/settings', editorCookie)).status, 200)
  assert.equal((await request('/sw-admin/settings?tab=general', editorCookie)).status, 403)
})
