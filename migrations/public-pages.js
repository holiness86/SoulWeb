const mongoose = require('mongoose')
const Service = require('../models/service.model')
const { normalize } = require('../controllers/page-fields')

const services = [
  ['website', 'window-sidebar', 'طراحی سایت', 'برای معرفی کسب‌وکار، از پرسش‌های مشتری شروع می‌کنیم. چه ارائه می‌دهید و چطور می‌توان با شما ارتباط گرفت؟', 'صفحه‌های اصلی را بر اساس همین پرسش‌ها می‌چینیم. سپس مسیر آشنایی با خدمات تا ارسال درخواست را روی موبایل و رایانه مرور می‌کنیم.'],
  ['online-menu', 'qr-code', 'طراحی منوی آنلاین', 'مشتری روی گوشی، دسته‌ها را مرور می‌کند و پیش از سفارش، توضیحات و قیمت هر مورد را می‌بیند.', 'برای چیدمان منو از فهرست واقعی غذاها و نوشیدنی‌ها شروع می‌کنیم. نام، تصویر و توضیح هر مورد را کنار هم قرار می‌دهیم تا مقایسه آسان باشد.'],
  ['content', 'pen', 'تولید محتوا', 'معرفی خدمات، توضیح محصول و مقاله را با لحن برندتان و به زبان مخاطب می‌نویسیم.', 'موضوع و هدف هر صفحه را با شما مشخص می‌کنیم. برای نوشتن متن از اطلاعات کسب‌وکار و پرسش‌های رایج مشتریانتان کمک می‌گیریم.'],
  ['graphic-design', 'vector-pen', 'طراحی گرافیک', 'رنگ، تصویر و نوشته را در بنرها و طرح‌های دیجیتال با هویت بصری برندتان هماهنگ می‌کنیم.', 'از پیام اصلی طرح و محل نمایش آن شروع می‌کنیم. اندازه، ترکیب‌بندی و ترتیب دیده‌شدن عناصر را متناسب با همان فضا انتخاب می‌کنیم.'],
  ['custom', 'code-slash', 'توسعه اختصاصی', 'برای کارهایی مثل رزرو نوبت یا پیگیری سفارش، سامانه‌ای متناسب با روند کارتان می‌سازیم.', 'با تیم شما مراحل کار را مرور می‌کنیم تا مشخص شود هر فرد به چه فرم‌ها، اطلاعات و دسترسی‌هایی در پنل نیاز دارد.'],
  ['wordpress', 'wordpress', 'طراحی سایت وردپرسی', 'برای معرفی شرکت یا انتشار مقاله، سایتی طراحی می‌کنیم که تیم شما بتواند متن و تصویرهایش را ویرایش کند.', 'نوع نوشته‌ها، دسته‌بندی و بخش‌های قابل ویرایش را بر اساس برنامه انتشار محتوای شما مشخص می‌کنیم.'],
  ['store', 'cart4', 'طراحی فروشگاه اینترنتی', 'از جست‌وجوی کالا تا ثبت سفارش، مسیر خرید را بر اساس محصولات شما طراحی می‌کنیم.', 'مشتری مشخصات و موجودی کالا را می‌بیند و گزینه‌های خرید را مقایسه می‌کند. روش‌های پرداخت و ارسال را با شما انتخاب می‌کنیم.'],
  ['design', 'bezier2', 'طراحی رابط و تجربه کاربری', 'پیش از کدنویسی، مسیرهای اصلی سایت را در یک نمونه تعاملی با هم بررسی می‌کنیم.', 'برای هر صفحه، از کاری که کاربر می‌خواهد انجام دهد شروع می‌کنیم. بعد جای دکمه‌ها، متن‌ها و فرم‌ها را در نمایشگرهای مختلف می‌سنجیم.']
]

module.exports = async function publicPages() {
  const markers = mongoose.connection.collection('migrations')
  const key = { _id: 'public-services-v1' }
  if (!await markers.findOne(key)) {
    for (const [order, [slug, icon, title, summary, description]] of services.entries()) {
      await Service.updateOne({ slug }, { $setOnInsert: {
        slug, legacyKey: slug, icon, title, summary, description, order, published: true
      } }, { upsert: true })
    }
    await markers.updateOne(key, { $set: { completedAt: new Date() } }, { upsert: true })
  }
  for (const Model of [require('../models/teamMember.model'), require('../models/portfolio.model'), require('../models/package.model')]) {
    const missing = { slug: { $in: [null, ''] } }
    for await (const item of Model.find(missing).select('title name').lean().cursor()) {
      const slug = (normalize(item.title || item.name || '').slice(0, 85) || 'item') + '-' + item._id
      await Model.collection.updateOne({ _id: item._id, ...missing }, { $set: { slug } })
    }
  }
}
