// Compress only fixed, deploy-time text assets. No database, upload or session access.
// Cache at most two encodings per named file, and let the existing static handler
// serve identity/ranges or act as a fallback if reading/compressing fails.
const fs = require('node:fs/promises')
const path = require('node:path')
const zlib = require('node:zlib')
const { promisify } = require('node:util')
const gzip = promisify(zlib.gzip)
const brotli = promisify(zlib.brotliCompress)
const files = new Set([
  '/css/bootstrap.rtl.min.css', '/css/icons-1.13.1/font/bootstrap-icons.min.css',
  ...['brand','home','style','studio','header','conversion','catalog','page-banners','accessibility','client-portal'].map(name=>'/css/'+name+'.css'),
  ...['home','theme','script','page-banners','client-portal'].map(name=>'/js/'+name+'.js')
])
function assetEncoding(root) {
  const cache = new Map()
  async function get(file, encoding) {
    const key = file+':'+encoding
    const target=path.join(root,file.slice(1))
    const stat=await fs.stat(target)
    const version=stat.mtimeMs+':'+stat.size
    let entry=cache.get(key)
    if (entry?.version!==version) {
      const pending=fs.readFile(target).then(async input=>{
        const data=encoding==='br'
          ? await brotli(input,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}})
          : await gzip(input,{level:6})
        return {data,modified:stat.mtime}
      }).catch(error=>{if(cache.get(key)?.pending===pending)cache.delete(key);throw error})
      entry={version,pending}
      cache.set(key,entry)
    }
    return entry.pending
  }
  return async (req,res,next)=>{
    if (!['GET','HEAD'].includes(req.method)||!files.has(req.path)) return next()
    res.vary('Accept-Encoding')
    if(req.get('Range'))return next()
    const encoding=req.acceptsEncodings('br','gzip','identity')
    if(encoding!=='br'&&encoding!=='gzip')return next()
    let result
    try {result=await get(req.path,encoding)}catch{return next()}
    if(res.headersSent)return
    res.type(path.extname(req.path))
    res.set({
      'Content-Encoding':encoding,
      'Cache-Control':req.path.startsWith('/css/icons-1.13.1/')?'public, max-age=31536000, immutable':'public, max-age=3600',
      'Last-Modified':result.modified.toUTCString()
    })
    res.send(result.data)
  }
}
module.exports=assetEncoding
