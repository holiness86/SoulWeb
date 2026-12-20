const moment     = require('jalali-moment');
const toEnglishDigits = (str) => {
  if (!str) return str
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹'
  const arabicDigits  = '٠١٢٣٤٥٦٧٨٩'
  return String(str)
    .replace(/[۰-۹]/g, d => String(persianDigits.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(arabicDigits.indexOf(d)))
}

const normalizeDate = (value) => {
  if (!value) return null
  const cleaned = toEnglishDigits(value).trim()
  const parsed = moment(cleaned, 'jYYYY/jMM/jDD', true)
  if (!parsed.isValid() || parsed.format('jYYYY/jMM/jDD') !== cleaned) return null
  return parsed.locale('en').toDate()
}

const normalizeTechStack = (value) => {
  if (!value) return []
  if (Array.isArray(value)) {
    return value.map(item => String(item).trim()).filter(Boolean)
  }
  return String(value).split(/[,،·|]/).map(item => item.trim()).filter(Boolean)
}

const normalizeProgress = (value) => {
  const num = parseInt(toEnglishDigits(value), 10)
  if (Number.isNaN(num)) return 0
  return Math.max(0, Math.min(100, num))
}
module.exports = { normalizeDate, normalizeProgress, normalizeTechStack, toEnglishDigits }
