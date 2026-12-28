const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])

function originOf(value) {
  try { return new URL(value).origin } catch { return null }
}

function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
  })
  if (safeMethods.has(req.method)) return next()
  const origin = req.get('origin')
  const allowed = new Set([originOf(process.env.SITE_URL), originOf(req.protocol + '://' + req.get('host'))].filter(Boolean))
  if (req.get('sec-fetch-site') === 'cross-site' || (origin && !allowed.has(originOf(origin)))) {
    return res.sendStatus(403)
  }
  next()
}

function throttle({ limit, windowMs, maxKeys = 10000, clock = Date.now }) {
  const records = new Map()
  function blocked(req,res) { const message='تعداد درخواست ها زیاد است. کمی بعد دوباره تلاش کنید.'; return req.get?.('accept')?.includes('application/json') ? res.status(429).json({success:false,message}) : res.status(429).send(message) }
  return (req, res, next) => {
    const now = clock()
    const key = req.ip || req.socket?.remoteAddress || 'unknown'
    let record = records.get(key)
    if (!record || record.until <= now) {
      if (records.size >= maxKeys && !record) {
        for (const [id, entry] of records) if (entry.until <= now) records.delete(id)
        if (records.size >= maxKeys) {
          res.set('Retry-After', String(Math.ceil(windowMs / 1000)))
          return blocked(req,res)
        }
      }
      record = { count: 0, until: now + windowMs }
      records.set(key, record)
    }
    if (record.count >= limit) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((record.until - now) / 1000))))
      return blocked(req,res)
    }
    record.count++
    next()
  }
}

module.exports = { securityHeaders, throttle }
