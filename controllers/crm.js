function dateKey(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(value)
  const get = name => parts.find(part => part.type === name).value
  return get('year')+'-'+get('month')+'-'+get('day')
}
function validDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value+'T12:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
}
function phoneKey(value) {
  return String(value || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[\s()-]/g, '')
}
function phoneVariants(value) {
  const phone = phoneKey(value)
  if (!/^\+?\d{7,15}$/.test(phone)) return []
  const mobile = /^(?:0|\+98|0098|98)(9\d{9})$/.exec(phone)
  return mobile ? ['0'+mobile[1], '+98'+mobile[1], '0098'+mobile[1], '98'+mobile[1]] : [phone]
}
function contactMatch(person) {
  const variants = phoneVariants(person.phone)
  const email = typeof person.email === 'string' ? person.email.trim().toLowerCase() : ''
  const choices = []
  if (variants.length) choices.push({ phone: { $in: variants } })
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) choices.push({ email })
  return choices.length ? { $or: choices } : null
}
const terminalStages = ['توافق شد', 'عدم همکاری']
function followUpFilter(kind, today) {
  const open = { client: null, stage: { $nin: terminalStages } }
  switch(kind) {
    case 'due': return { ...open, nextFollowUp: { $gt: '', $lte: today } }
    case 'overdue': return { ...open, nextFollowUp: { $gt: '', $lt: today } }
    case 'today': return { ...open, nextFollowUp: today }
    case 'upcoming': return { ...open, nextFollowUp: { $gt: today } }
    case 'unscheduled': return { ...open, $or: [{nextFollowUp: null},{nextFollowUp:''}] }
    case 'agreed': return {client:null,stage:'توافق شد'}
    case 'converted': return {client:{$ne:null}}
    case 'unconverted': return {client:null}
    default: return {}
  }
}
function followUpState(person, today) {
  if (person.client) return { text:'مشتری ثبت شده', tone:'good' }
  if (person.stage === 'توافق شد') return { text:'آماده تبدیل به مشتری', tone:'good' }
  if (person.stage === 'عدم همکاری') return { text:'پرونده بسته', tone:'muted' }
  if (!validDateKey(person.nextFollowUp || '')) return { text:'بدون برنامه پیگیری', tone:'muted' }
  if (person.nextFollowUp < today) return { text:'پیگیری عقب افتاده', tone:'danger' }
  if (person.nextFollowUp === today) return { text:'پیگیری امروز', tone:'warn' }
  return { text:'پیگیری برنامه ریزی شده', tone:'good' }
}
module.exports = { dateKey, validDateKey, phoneKey, phoneVariants, contactMatch, terminalStages, followUpFilter, followUpState }
