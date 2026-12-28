const User      = require('../models/user.model')
const push = require('../push')
const app = require('express').Router()
const loginThrottle = require('../middlewares/security').throttle({ limit: 15, windowMs: 15 * 60 * 1000 })

app.get('/sw-admin/login', async (req, res) => {
  if (req.session?.user) return res.redirect('/sw-admin/');
  res.render('./admin/Login');
});

app.post('/sw-admin/login', loginThrottle, async (req, res) => {
  const { email, password, remember } = req.body || {};

  try {
    if (typeof email !== 'string' || typeof password !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !password || Buffer.byteLength(password) > 72) {
      return res.status(400).render('admin/Login', {
        error: 'ایمیل و رمز عبور را وارد کنید',
        email: typeof email === 'string' ? email : ''
      });
    }

    const user = await User.findOne({
      email: email.toLowerCase().trim()
    }).select('+password');

    if (!user) {
      return res.status(401).render('admin/Login', {
        error: 'ایمیل یا رمز عبور درست نیست',
        email
      });
    }

    if (!user.isActive) {
      return res.status(403).render('admin/Login', {
        error: 'حسابتان غیرفعال است',
        email
      });
    }

    const isMatch = await user.comparePassword(password);

    if (!isMatch) {
      return res.status(401).render('admin/Login', {
        error: 'ایمیل یا رمز عبور درست نیست',
        email
      });
    }

    await new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()))
    req.session.user = {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      accessVersion: user.accessVersion || 0
    };

    if (remember) req.session.cookie.maxAge = 1000 * 60 * 60 * 24 * 30;

    await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()))
    res.redirect('/sw-admin/');
  } catch (err) {
    console.error(err);
    res.status(500).render('admin/Login', {
      error: 'ورود به پنل ممکن نشد. دوباره تلاش کنید',
      email: typeof email === 'string' ? email : ''
    });
  }
});

app.post('/sw-admin/logout', async (req, res) => {
  await push.logout(req).catch(() => console.warn('Push logout failed'))
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/sw-admin/login');
  });
});

module.exports = app
