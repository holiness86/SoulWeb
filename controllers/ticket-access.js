const User = require('../models/user.model')
const { permissionFor } = require('../middlewares/auth')

async function handlers() {
  const people = await User.find({ isActive: true })
    .select('name permissions role').sort({ _id: 1 }).lean()
  return people.filter(person => permissionFor(person, 'tickets') === 'edit')
}

async function responsible(department, selected) {
  const people = await handlers()
  if (selected) return people.find(person => String(person._id) === selected)?._id
  const preferred = department === 'financial' ? 'accountant' : 'editor'
  return (people.find(person => person.role === preferred) ||
    people.find(person => person.role === 'admin') || people[0])?._id
}

module.exports = { handlers, responsible }
