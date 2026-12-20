const mongoose = require('mongoose');

// Singleton pattern — only one document exists in this collection
const settingSchema = new mongoose.Schema({
  siteName:    { type: String, default: 'سُل وب' },
  siteUrl:     { type: String },
  footerText: { type: String, default: 'سُل وب، تیم طراحی رابط کاربری و توسعه وب‌سایت و فروشگاه اینترنتی.' },
  aboutIntro: { type: String, default: 'ما طراح و توسعه‌دهنده وب هستیم. روی سایت‌های معرفی خدمات، فروشگاه‌های اینترنتی و ابزارهای مدیریت کسب‌وکار کار می‌کنیم.' },
  aboutText: { type: String, default: 'برای طراحی یک فروشگاه، هم مسیر خرید مشتری را بررسی می‌کنیم، هم کاری را که تیم شما بعد از ثبت سفارش انجام می‌دهد. این دو مسیر مشخص می‌کنند چه صفحه‌هایی بسازیم و چه اطلاعاتی در پنل مدیریت نمایش دهیم.' },
  logo:        { type: String },
  favicon:     { type: String },
  banners: [{
    url: { type: String, required: true },
    name: { type: String, default: '' },
    page: { type: String, enum: ['about', 'home', 'services', 'contact'], default: 'about' }
  }],
  email:       { type: String },
  phone:       { type: String },
  address:     { type: String },
  socialLinks: {
    instagram: { type: String },
    telegram:  { type: String },
    linkedin:  { type: String },
    github:    { type: String }
  },
  seo: {
    metaTitle:       { type: String },
    metaDescription: { type: String },
    keywords:        [{ type: String }]
  },
  smtp: {
    host:     { type: String },
    port:     { type: Number },
    user:     { type: String },
    pass:     { type: String, select: false }
  }
}, { timestamps: true });

module.exports = mongoose.model('Setting', settingSchema);
