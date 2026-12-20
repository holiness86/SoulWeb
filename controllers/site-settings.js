const Setting = require('../models/setting.model')

// Old defaults may already be stored. Preserve custom copy without rewriting the database.
const previous = {
  "footerText": "تیم سُل وب روح وب‌سایت‌ها را می‌آفریند. ما وب‌سایت‌هایی می‌سازیم که نه‌تنها زیبا هستند، بلکه کسب‌وکار شما را متحول می‌کنند.",
  "aboutIntro": "ما روح و اصالت را به کدهای مرده تزریق می‌کنیم تا پلتفرمی پویا، سریع و فراتر از استانداردهای روز برای بیزینس شما بسازیم.",
  "aboutText": "سُل وب به عنوان یک آژانس پریمیوم در حوزه طراحی و توسعه وب، با هدف پایان دادن به قالب‌های تکراری و آماده پا به میدان گذاشته است. تمرکز اصلی ما بر پیاده‌سازی زیرساخت‌های مهندسی‌شده با ساختار منظم Node.js و معماری MVC است. ما باور داریم که هر برند بزرگی نیاز به یک اثر هنری دیجیتال منحصربه‌فرد دارد که با سرعت خارق‌العاده و امنیت نفوذناپذیر، مخاطبانش را شیفته خود کند."
}

module.exports = async function siteSettings() {
  const settings = await Setting.findOne().lean()
  if (!settings) return null
  for (const [key, text] of Object.entries(previous)) {
    if (settings[key] === text) settings[key] = Setting.schema.path(key).defaultValue
  }
  return settings
}
