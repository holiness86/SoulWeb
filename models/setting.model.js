const mongoose = require('mongoose');

// Singleton pattern — only one document exists in this collection
const settingSchema = new mongoose.Schema({
  siteName:    { type: String, default: 'سُل وب' },
  siteUrl:     { type: String },
  footerText: { type: String, default: 'تیم سُل وب روح وب‌سایت‌ها را می‌آفریند. ما وب‌سایت‌هایی می‌سازیم که نه‌تنها زیبا هستند، بلکه کسب‌وکار شما را متحول می‌کنند.' },
  aboutIntro: { type: String, default: 'ما روح و اصالت را به کدهای مرده تزریق می‌کنیم تا پلتفرمی پویا، سریع و فراتر از استانداردهای روز برای بیزینس شما بسازیم.' },
  aboutText: { type: String, default: 'سُل وب به عنوان یک آژانس پریمیوم در حوزه طراحی و توسعه وب، با هدف پایان دادن به قالب‌های تکراری و آماده پا به میدان گذاشته است. تمرکز اصلی ما بر پیاده‌سازی زیرساخت‌های مهندسی‌شده با ساختار منظم Node.js و معماری MVC است. ما باور داریم که هر برند بزرگی نیاز به یک اثر هنری دیجیتال منحصربه‌فرد دارد که با سرعت خارق‌العاده و امنیت نفوذناپذیر، مخاطبانش را شیفته خود کند.' },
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
