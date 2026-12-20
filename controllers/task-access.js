const User = require('../models/user.model')
function taskScope(req, res) {
  return res.locals.manageAccounts ? {} : { assignedTo: req.session.user.id }
}

function availableTaskAssignees(res) {
  return res.locals.manageAccounts
    ? User.find({ isActive: true }).select('name email').sort({ name: 1 }).lean()
    : []
}

module.exports = { taskScope, availableTaskAssignees }
