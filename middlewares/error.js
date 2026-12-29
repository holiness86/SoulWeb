module.exports = (err, req, res, next) => {
  if (res.headersSent) return next(err)
  const status = err.status >= 400 && err.status < 500 ? err.status :
    err.name === 'ValidationError' || err.name === 'CastError' ? 400 : err.code === 11000 ? 409 : 500
  if (status === 500) console.error(err)
  res.status(status)
  if (req.is('json') || /application\/json/i.test(req.get('Accept') || '') || req.path.includes('/api/') || req.xhr) {
    return res.json({ success: false, message: status === 500 ? 'درخواست انجام نشد. کمی بعد دوباره تلاش کنید' : 'اطلاعات درخواست را بررسی کنید' })
  }
  res.render(status === 404 ? '404' : '500', { status }, (renderError,html)=>{
    if(renderError){console.error('Error page render failed',renderError.name);return res.type('html').send('<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>درخواست انجام نشد</title><h1>خطایی در سرور رخ داد</h1><a href="/">بازگشت به صفحه اصلی</a></html>')}
    res.send(html)
  })
}
