const Setting = require('../models/setting.model')
const { presentSettings } = require('./brand-copy')

module.exports = async function siteSettings() {
  return presentSettings(await Setting.findOne().lean())
}
