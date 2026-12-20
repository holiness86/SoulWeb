// Each channel survives the redirect and is consumed by its destination only.
module.exports = (req, res, next) => {
  req.flash = (channel, message) => {
    const messages = req.session.flash || {}
    if (message !== undefined) {
      messages[channel] = message
      req.session.flash = messages
      return
    }
    const value = messages[channel]
    delete messages[channel]
    if (!Object.keys(messages).length) delete req.session.flash
    return value
  }
  next()
}
