const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const root = path.resolve(__dirname, '..');
const template = path.join(root, 'views/index.ejs');
const render = data => ejs.renderFile(template, { siteSetting: null, portfolio: [], packages: [], ...data });

// These are rendering/integration checks, independent of MongoDB and Chrome.
test('empty collections render useful content and navigation without JavaScript', async () => {
  const html = await render({});
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<main id="main" tabindex="-1">/);
  assert.match(html, /class="nav-switch"[^>]*aria-controls="siteNav"/);
  assert.match(html, /<nav class="site-nav" id="siteNav"/);
  assert.match(html, /هنوز پروژه ای منتشر نشده است/);
  assert.match(html, /برای برآورد هزینه/);
  assert.doesNotMatch(html, /id="preloader"|href="#"|\.html["']/);
  for (const match of html.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(html.includes(`id="${match[1]}"`), `Missing anchor target: ${match[1]}`);
  }
});

test('project data, category filtering and package features survive rendering', async () => {
  const html = await render({
    portfolio: [{title:'فروشگاه آزمایشی', category:'store', description:'<p>متن توضیح</p>', liveUrl:'https://example.com/store', coverImage:'/uploads/portfolio/example.jpg', coverImageAlt:'تصویر فروشگاه'}],
    packages: [{name:'پکیج ویژه', category:'store', isFeatured:true, features:['پرداخت آنلاین','پشتیبانی']}]
  });
  assert.match(html, /data-category="store"/);
  assert.match(html, /aria-controls="portfolio-grid"/);
  assert.match(html, /href="https:\/\/example.com\/store"/);
  assert.match(html, /alt="تصویر فروشگاه"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /<p>متن توضیح<\/p>/);
  assert.match(html, /package-card--featured/);
  assert.match(html, /پرداخت آنلاین/);
  assert.match(html, /aria-label="درخواست مشاوره برای پکیج ویژه"/);
});

test('untrusted data is escaped and executable project/media URLs are rejected', async () => {
  const html = await render({
    siteSetting: {seo:{metaTitle:'<script>alert(1)</script>'}},
    portfolio: [{title:'<img src=x onerror=alert(1)>', category:'other', description:'<script>alert(1)</script>', liveUrl:'javascript:alert(1)', coverImage:'javascript:alert(1)'}],
    packages: [{name:'<script>alert(2)</script>', features:['<img src=x>']}]
  });
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert|<img src=x|(?:src|href)="javascript:/);
});

test('SEO settings and configured social/contact links remain dynamic', async () => {
  const html = await render({siteSetting:{siteUrl:'https://example.com/', seo:{metaTitle:'عنوان سایت',metaDescription:'توضیح سایت'}, socialLinks:{instagram:'https://instagram.com/example'}, email:'team@example.com', phone:'+982112345678', address:'نشانی آزمایشی'}});
  assert.match(html, /<title>عنوان سایت<\/title>/);
  assert.match(html, /rel="canonical" href="https:\/\/example.com\/"/);
  assert.match(html, /href="https:\/\/instagram.com\/example"/);
  assert.match(html, /href="mailto:team@example.com"/);
  assert.match(html, /href="tel:\+982112345678"/);
});

test('all homepage static resources exist and local page links resolve to project routes', async () => {
  const html = await render({});
  for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) {
    assert.ok(fs.existsSync(path.join(root, 'public', decodeURIComponent(match[1]))), `Missing resource: ${match[1]}`);
  }
  const server = fs.readFileSync(path.join(root, 'routes/public.js'), 'utf8');
  for (const match of html.matchAll(/href="(\/[^"#?]*)"/g)) {
    if (match[1] === '/manifest.json' || fs.existsSync(path.join(root, 'public', decodeURIComponent(match[1]))) && match[1] !== '/') continue;
    if(match[1]==='/clients/portal/login'){assert.match(fs.readFileSync(path.join(root,'routes/client-portal.js'),'utf8'),/router\.get\(BASE\+'\/login'/);continue;}
    assert.ok(server.includes(`app.get('${match[1]}'`), `Missing route: ${match[1]}`);
  }
  const css = fs.readFileSync(path.join(root, 'public/assets/css/home.css'),'utf8');
  for (const match of css.matchAll(/url\(['"]?(\/assets\/[^)'" ]+)/g)) {
    assert.ok(fs.existsSync(path.join(root, 'public', decodeURIComponent(match[1]))), `Missing CSS asset: ${match[1]}`);
  }
});
