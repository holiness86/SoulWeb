const Category = require('../models/category')

module.exports = async function migrateCategoryColors() {
  const migrations = Category.db.collection('migrations')
  const marker = { _id: 'category-brand-colors-v1' }
  if (await migrations.findOne(marker)) return

  // Match each former default independently so custom values survive.
  const defaults = { color: '#6447f4', gradient: 'linear-gradient(135deg,#6447f4,#0090e8)' }
  for (const [field, value] of Object.entries(defaults)) {
    await Category.updateMany({ [field]: value }, {
      $set: { [field]: Category.schema.path(field).defaultValue }
    }, { timestamps: false })
  }
  await migrations.updateOne(marker, { $setOnInsert: { appliedAt: new Date() } }, { upsert: true })
}
