// Keep actual numbers numeric, including negative totals.
module.exports = value => {
  let text = String(value ?? '')
  if (typeof value !== 'number' && /^[\s\p{Cf}\p{Cc}]*[=+@\-＝＋＠－]/u.test(text)) text = "'" + text
  return '"' + text.replace(/"/g, '""') + '"'
}
