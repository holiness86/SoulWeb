// Accepted versions are tied to the notice displayed on the submitting form.
const version = 'privacy-v1'
function receipt(body, purpose) {
  if (body?.privacyConsent !== version) return null
  return { version, purpose, acceptedAt: new Date() }
}
module.exports = { receipt, version }
