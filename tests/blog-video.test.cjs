const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const express = require('express')
const richText = require('../controllers/rich-text')

const url = '/uploads/media/12345678-1234-1234-1234-123456789abc.mp4'
const box = (type, payload) => {
  const size = Buffer.alloc(4)
  size.writeUInt32BE(payload.length + 8)
  return Buffer.concat([size, Buffer.from(type), payload])
}
const candidate = Buffer.concat([
  box('ftyp', Buffer.from('isom0000isom')),
  box('moov', Buffer.from('structure')),
  box('mdat', Buffer.from('data'))
])

test('blog video sanitizer preserves native local playback, never remote embeds or autoplay', () => {
  const html = '<p>intro</p><video src="' + url + '" controls autoplay onerror="alert(1)" aria-label="راهنما"></video><p>end</p>'
  assert.doesNotMatch(richText(html), /<video/)
  for (const publicView of [false,true]) {
    const clean = richText(html,publicView,true)
    assert.match(clean, /<video\b/)
    assert.ok(clean.includes(url))
    assert.match(clean, /controls/)
    assert.match(clean, /preload="none"/)
    assert.match(clean, /ql-blog-video/)
    assert.doesNotMatch(clean, /autoplay|onerror/)
    assert.match(clean, /<p>end<\/p>/)
  }
  for(const src of ['https://foreign.example/video.mp4','//foreign.example/x.mp4','javascript:alert(1)','/uploads/media/a.mp4','/uploads/media/../secret.mp4']) {
    assert.doesNotMatch(richText('<video src="'+src+'"></video>',true,true), /<video/)
  }
  assert.doesNotMatch(richText('<iframe src="https://example.com"></iframe>',true,true), /iframe/)
  assert.match(richText('<img src="/uploads/media/photo.webp" alt="image">',true), /loading="lazy"/)
})

test('MP4 upload stages privately, validates format, publishes final name and supports byte ranges', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'soulweb-video-'))
  process.env.UPLOAD_DIR = root
  const videos = require('../video-service')
  const library = require('../media-library')
  const app = express()
  app.post('/upload', library.parseUpload, (req,res) => {
    if(!req.file) return res.sendStatus(400)
    res.status(201).json({url:'/uploads/media/'+req.file.filename})
  })
  app.use('/uploads', express.static(root,{dotfiles:'deny'}))
  const srv = app.listen(0,'127.0.0.1')
  await new Promise(resolve=>srv.once('listening',resolve))
  t.after(async()=>{ await new Promise(resolve=>{srv.close(resolve);srv.closeAllConnections()});await fs.rm(root,{recursive:true,force:true}) })
  const origin='http://127.0.0.1:'+srv.address().port
  const send = async (data,type='video/mp4',name='clip.mp4',field='blogVideo') => {
    const form=new FormData()
    form.set('file',new Blob([data],{type}),name)
    return fetch(origin+'/upload?field='+field,{method:'POST',body:form})
  }
  assert.equal((await send(Buffer.from('not a video'))).status,400)
  assert.equal((await send(candidate,'image/jpeg','clip.jpg')).status,400)
  assert.equal((await send(candidate,'video/mp4','clip.html')).status,400)
  assert.equal((await send(candidate,'video/mp4','clip.mp4','editor')).status,400)
  assert.equal((await send(candidate,'video/mp4','clip.mp4','blog')).status,400)
  const response=await send(candidate)
  assert.equal(response.status,201)
  const body=await response.json()
  assert.ok(videos.validUrl(body.url))
  assert.equal((await fs.readdir(path.join(root,'.video-tmp'))).length,0)
  assert.equal((await fs.readdir(path.join(root,'media'))).length,1)
  const ranged=await fetch(origin+body.url,{headers:{Range:'bytes=0-7'}})
  assert.equal(ranged.status,206)
  assert.match(ranged.headers.get('content-type'),/^video\/mp4/)
})

test('blog posters survive editing and use only managed local images', () => {
  const poster = url.replace('.mp4', '.webp')
  const cover = poster.replace('/media/', '/blog/')
  const html = value => `<video src="${url}" poster="${value}" autoplay onerror="bad()"></video>`
  const saved = richText(html(poster), false, true)
  assert.ok(richText(saved,true,true,cover).includes('poster="' + poster + '"'))
  for (const bad of ['https://example.com/p.jpg', '//example.com/p.png', 'data:image/png,x', poster + '?x', poster + '/..', url, poster.replace('.webp','.svg')]) {
    const clean = richText(html(bad), false, true, cover)
    assert.doesNotMatch(clean, /poster=|autoplay|onerror/)
    assert.ok(richText(clean,true,true,cover).includes('poster="' + cover + '"'))
    assert.doesNotMatch(richText(clean,true,true,bad), /poster=/)
  }
})
