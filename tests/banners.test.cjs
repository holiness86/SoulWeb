const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const registerBanners = require('../routes/banners');
const ejs = require('ejs');
const Setting = require('../models/setting.model');
const root = path.resolve(__dirname, '..');

test('banner routes handle uploads, append, deletion and failures without a live database', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'soulweb-banners-'));
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  let saved = new Setting({ banners: [] });
  let fail = false;
  registerBanners(app, {
    uploadStorage: { directory: section => path.join(directory, 'persistent', section) },
    requireAdminAuth: (req, res, next) => req.headers.authorization === 'test' ? next() : res.sendStatus(401),
    Setting: { findOneAndUpdate: async (filter, update) => {
      if (fail) throw new Error('Database unavailable');
      if (update.$push) { saved.banners.push(...update.$push.banners.$each); await saved.validate(); return saved; }
      const found = saved.banners.id(filter['banners._id']);
      if (!found) return null;
      const previous = saved.toObject();
      if (update.$set) { found.page = update.$set['banners.$.page']; await saved.validate(); return previous; }
      saved.banners.pull(found._id);
      return previous;
    } }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}/sw-admin/settings/banners`;
  const png = await require("sharp")({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
  const corrupt = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const upload = async (count, options = {}) => {
    const body = new FormData();
    if (options.page !== undefined) body.append('page', options.page);
    for (let i = 0; i < count; i++) body.append('banners', new Blob([options.data || png], { type: options.type || 'image/png' }), 'banner.png');
    return fetch(url, { method: 'POST', body, headers: options.anonymous ? {} : { authorization: 'test' }, redirect: 'manual' });
  };
  const isError = response => assert.match(response.headers.get('location'), /tab=site&error=/);
  const files = () => fs.readdirSync(path.join(directory, 'persistent/banners'));
  assert.equal((await upload(1, { anonymous: true })).status, 401);
  assert.match((await upload(1)).headers.get('location'), /success=/);
  assert.equal(saved.banners.length, 1);
  assert.equal(saved.banners[0].page, 'about');
  const original = saved.banners[0].url;
  assert.match(original, /\.webp$/);
  isError(await upload(1, { data: corrupt }));
  await upload(2, { page: 'home' });
  assert.equal(saved.banners.length, 3);
  assert.equal(saved.banners[1].page, 'home');
  assert.equal(saved.banners[0].url, original);
  assert.equal(new Set(saved.banners.map(b => b.url)).size, 3);
  isError(await upload(0));
  isError(await upload(1, { type: 'image/svg+xml' }));
  isError(await upload(1, { data: 'not an actual image file' }));
  isError(await upload(11));
  isError(await upload(1, { data: Buffer.alloc(5 * 1024 * 1024 + 1) }));
  assert.equal(files().length, 3);
  isError(await upload(1, { page: 'invalid' }));
  assert.equal(files().length, 3);
  const move = (id, page, anonymous = false) => fetch(`${url}/${id}/page`, {
    method: 'POST', body: new URLSearchParams({ page }), headers: anonymous ? {} : { authorization: 'test' }, redirect: 'manual'
  });
  const id = saved.banners[0]._id;
  assert.equal((await move(id, 'contact', true)).status, 401);
  isError(await move(id, 'invalid'));
  isError(await move('bad-id', 'home'));
  isError(await move('000000000000000000000000', 'home'));
  assert.match((await move(id, 'services')).headers.get('location'), /success=/);
  assert.equal(saved.banners[0].page, 'services');
  assert.equal(saved.banners[0].url, original);
  fail = true;
  isError(await move(id, 'about'));
  assert.equal(saved.banners[0].page, 'services');
  isError(await upload(1));
  assert.equal(files().length, 3);
  fail = false;
  const deletion = await fetch(`${url}/${saved.banners[0]._id}/delete`, { method: 'POST', headers: { authorization: 'test' }, redirect: 'manual' });
  assert.match(deletion.headers.get('location'), /success=/);
  assert.equal(saved.banners.length, 2);
  assert.equal(files().length, 2);
  isError(await fetch(`${url}/invalid/delete`, { method: 'POST', headers: { authorization: 'test' }, redirect: 'manual' }));
});

test('public pages replace only their hero and retain fallback and legacy about banners', async () => {
  const render = (file, banners) => ejs.renderFile(path.join(root, `views/${file}.ejs`), {
    themeColor: '#222', lightThemeColor: '#fff', siteSetting: { banners }, members: [], services: [], portfolio: [], packages: []
  });
  const banner = { url: '/uploads/banners/abc-123.png', name: 'Banner' };
  const fallback = await render('about', []);
  assert.match(fallback, /id="page-title"/);
  assert.doesNotMatch(fallback, /data-page-banners/);
  const legacy = await render('about', [banner]);
  assert.match(legacy, /data-page-banners/);
  assert.doesNotMatch(legacy, /id="page-title"|درباره آژانس دیجیتال/);
  assert.match(legacy, /شیوه همکاری/);
  assert.match(legacy, /<h1 class="banner-sr-only">درباره ما/);
  const moved = await render('about', [{ ...banner, page: 'home' }]);
  assert.match(moved, /id="page-title"/);
  assert.doesNotMatch(moved, /data-page-banners/);
  for (const [file, page] of [['index', 'home'], ['about', 'about'], ['services', 'services'], ['contact', 'contact']]) {
    const html = await render(file, [{ ...banner, page }, { ...banner, url: '/uploads/banners/def-456.jpg', page }]);
    assert.equal((html.match(/data-banner-slide\b/g) || []).length, 2);
    assert.match(html, /data-banner-prev/);
    assert.match(html, /data-banner-next/);
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.doesNotMatch(await render(file, [{ url: 'javascript:alert(1)', page }]), /data-page-banners/);
  }
});

test('settings renders old records, multiple banners and escaped names', async () => {
  const template = path.join(root, 'views/admin/Settings.ejs');
  const themeColor = require('../public/sw-admin/manifest.json').theme_color;
  const empty = await ejs.renderFile(template, { setting: {}, settingsTab: 'site', themeColor, lightThemeColor: '#fff' });
  assert.match(empty, /هنوز بنری اضافه نشده/);
  assert.match(empty, /id="tab-site"/);
  assert.match(empty, /enctype="multipart\/form-data"/);
  const setting = new Setting({ banners: [{ url: '/uploads/banners/a.png', name: '<script>alert(1)</script>' }, { url: '/uploads/banners/b.png' }] });
  const html = await ejs.renderFile(template, { setting, settingsTab: 'site', themeColor, lightThemeColor: '#fff' });
  assert.match(html, /&lt;script&gt;alert/);
  assert.equal((html.match(/aria-label="حذف بنر /g) || []).length, 2);
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
});
