const User = require('../models/user.model')
function taskScope(req, res) {
  return res.locals.manageAccounts ? {} : { assignedTo: req.session.user.id }
}

const eligibleAssignee = { isActive: true, $or: [
  { role: 'admin' }, { role: 'editor', permissions: null }, { role: { $in: ['editor', 'accountant'] }, 'permissions.tasks': { $in: ['view', 'edit'] } }
] }

function availableTaskAssignees(res) {
  return res.locals.manageAccounts
    ? User.find(eligibleAssignee).select('name email').sort({ name: 1 }).lean()
    : []
}

module.exports = { eligibleAssignee, taskScope, availableTaskAssignees }
