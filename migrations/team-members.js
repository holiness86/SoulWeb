const TeamMember = require('../models/teamMember.model')
const User = require('../models/user.model')

// Public cards formerly embedded in views/about.ejs, in their original order.
const founders = [
  {
    legacyKey: 'about:ali', name: 'علی شبانی', position: 'هم‌بنیان‌گذار و توسعه‌دهنده فول‌استک وب',
    bio: 'متخصص در معماری بک‌اند Node.js، ساختارهای پیچیده پایگاه داده و مهندسی فرانت‌اند داینامیک.',
    avatarIcon: 'person-fill-gear', contacts: [
      { title: 'لینکدین', icon: 'linkedin', value: '#' },
      { title: 'گیت‌هاب', icon: 'github', value: '#' }
    ]
  },
  {
    legacyKey: 'about:arshia', name: 'عرشیا رضادوست', position: 'هم‌بنیان‌گذار و مدیر توسعه تجاری',
    bio: 'مدیریت استراتژی مارکتینگ پروژه‌ها، آنالیز نیازمندی‌های مشتریان و تضمین کیفیت خروجی آژانس دیجیتال.',
    avatarIcon: 'person-fill-check', contacts: [
      { title: 'لینکدین', icon: 'linkedin', value: '#' },
      { title: 'اینستاگرام', icon: 'instagram', value: '#' }
    ]
  }
]

module.exports = async function migrateTeamMembers() {
  const migrations = TeamMember.db.collection('migrations')
  const marker = { _id: 'team-members-v1' }
  if (await migrations.findOne(marker)) return

  await TeamMember.init() // Ensure the unique legacy key index exists before any upsert.
  const users = await User.find().select('name avatar email role isActive createdAt').sort({ createdAt: 1, _id: 1 }).lean()
  const profiles = founders.concat(users.map(user => ({
    legacyKey: 'user:' + user._id,
    name: user.name, image: user.avatar || '',
    position: user.role === 'admin' ? 'مدیر کل سیستم' : 'ویرایشگر',
    published: false,
    account: { email: user.email, role: user.role, isActive: user.isActive, joinedAt: user.createdAt }
  })))

  await TeamMember.bulkWrite(profiles.map((profile, order) => ({
    updateOne: {
      filter: { legacyKey: profile.legacyKey },
      update: { $setOnInsert: { ...profile, order, published: profile.published ?? true } },
      upsert: true
    }
  })))
  const copied = await TeamMember.countDocuments({ legacyKey: { $in: profiles.map(p => p.legacyKey) } })
  if (copied !== profiles.length) throw new Error('انتقال همهٔ اعضای تیم تأیید نشد')
  await migrations.updateOne(marker, { $setOnInsert: { completedAt: new Date(), copied } }, { upsert: true })
}
