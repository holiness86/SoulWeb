const Ticket = require('../models/Ticket.model')

module.exports = async (req, res, next) => {
    const admin = req.session?.user;

    if (!admin) return next();

    try {
        const name = String(admin.name || 'مدیر').trim();
        const words = name.split(/\s+/).filter(Boolean);

        res.locals.adminUser = {
            name: name,
            role: admin.role || 'مدیر',
            initials: words.slice(0, 2).map(w => w[0]).join('')
        };

        const openTickets = await Ticket.countDocuments({
            status: 'open'
        });

        res.locals.ticketBadge = openTickets;
        res.locals.notifCount = openTickets;

    } catch (err) {
        console.error('Admin locals error:', err);

        res.locals.ticketBadge = 0;
        res.locals.notifCount = 0;
    }

    next();
}
