const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const multer = require('multer');
const ejs = require('ejs');
const Setting = require('../models/setting.model');
const root = path.resolve(__dirname, '..');

test('banner routes handle uploads, append, deletion and failures without a live database', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'soulweb-banners-'));
  const app = express();
  let saved = new Setting({ banners: [] });
  let fail = false;
  const source = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const routes = source.slice(source.indexOf('// Site banners:'), source.indexOf('// End site banner routes.'));
  vm.runInNewContext(routes, {
    app, fs, path, multer, Buffer, require, console, __dirname: directory,
    requireAdminAuth: (req, res, next) => req.headers.authorization === 'test' ? next() : res.sendStatus(401),
    Setting: { findOneAndUpdate: async (filter, update) => {
      if (fail) throw new Error('Database unavailable');
      if (update.$push) { saved.banners.push(...update.$push.banners.$each); await saved.validate(); return saved; }
      const found = saved.banners.id(filter['banners._id']);
      if (!found) return null;
      const previous = saved.toObject();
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
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const upload = async (count, options = {}) => {
    const body = new FormData();
    for (let i = 0; i < count; i++) body.append('banners', new Blob([options.data || png], { type: options.type || 'image/png' }), 'banner.png');
    return fetch(url, { method: 'POST', body, headers: options.anonymous ? {} : { authorization: 'test' }, redirect: 'manual' });
  };
  const isError = response => assert.match(response.headers.get('location'), /tab=site&error=/);
  const files = () => fs.readdirSync(path.join(directory, 'public/uploads/banners'));
  assert.equal((await upload(1, { anonymous: true })).status, 401);
  assert.match((await upload(1)).headers.get('location'), /success=/);
  assert.equal(saved.banners.length, 1);
  const original = saved.banners[0].url;
  await upload(2);
  assert.equal(saved.banners.length, 3);
  assert.equal(saved.banners[0].url, original);
  assert.equal(new Set(saved.banners.map(b => b.url)).size, 3);
  isError(await upload(0));
  isError(await upload(1, { type: 'image/svg+xml' }));
  isError(await upload(1, { data: 'not an actual image file' }));
  isError(await upload(11));
  isError(await upload(1, { data: Buffer.alloc(5 * 1024 * 1024 + 1) }));
  assert.equal(files().length, 3);
  fail = true;
  isError(await upload(1));
  assert.equal(files().length, 3);
  fail = false;
  const deletion = await fetch(`${url}/${saved.banners[0]._id}/delete`, { method: 'POST', headers: { authorization: 'test' }, redirect: 'manual' });
  assert.match(deletion.headers.get('location'), /success=/);
  assert.equal(saved.banners.length, 2);
  assert.equal(files().length, 2);
  isError(await fetch(`${url}/invalid/delete`, { method: 'POST', headers: { authorization: 'test' }, redirect: 'manual' }));
});

test('settings renders old records, multiple banners and escaped names', async () => {
  const template = path.join(root, 'views/admin/Settings.ejs');
  const empty = await ejs.renderFile(template, { setting: {} });
  assert.match(empty, /هنوز بنری اضافه نشده/);
  assert.match(empty, /data-tab="site"/);
  assert.match(empty, /enctype="multipart\/form-data"/);
  const setting = new Setting({ banners: [{ url: '/uploads/banners/a.png', name: '<script>alert(1)</script>' }, { url: '/uploads/banners/b.png' }] });
  const html = await ejs.renderFile(template, { setting });
  assert.match(html, /&lt;script&gt;alert/);
  assert.equal((html.match(/aria-label="حذف بنر /g) || []).length, 2);
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
});
