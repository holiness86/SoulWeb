// Offline, pure transformations of plain Ticket snapshots. No database or startup hooks.
const { createCipheriv, createDecipheriv, createHmac, randomBytes } = require('node:crypto')
const fields = ['requesterPhone', 'requesterEmail']

module.exports = function prepare({ keyId, encryptionKey, indexKey }) {
  if (typeof keyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(keyId) ||
      ![encryptionKey,indexKey].every(key => Buffer.isBuffer(key) && key.length === 32) ||
      encryptionKey.equals(indexKey)) throw new Error('Two independent keys and a key ID are required')

  function blindIndex(field, value) {
    if (!fields.includes(field) || typeof value !== 'string') throw new Error('Invalid index input')
    // Exact match on the application's stored representation.
    return createHmac('sha256', indexKey).update(JSON.stringify(['Ticket',1,keyId,field,value])).digest('hex')
  }

  function transform(ticket, rollback) {
    if (!ticket?._id) throw new Error('Missing ticket identity')
    const result = { ...ticket }
    for (const field of fields) {
      const slot = field + 'Protected'
      const value = ticket[field]
      const aad = Buffer.from(JSON.stringify(['Ticket',1,keyId,String(ticket._id),field]))
      const sealed = ticket[slot]
      if (sealed !== undefined) {
        if (sealed?.version !== 1 || sealed.keyId !== keyId) throw new Error('Unknown envelope or key version')
        const iv = Buffer.from(sealed.iv,'base64')
        const tag = Buffer.from(sealed.tag,'base64')
        if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid envelope')
        const cipher = createDecipheriv('aes-256-gcm', encryptionKey, iv, {authTagLength:16})
        cipher.setAAD(aad)
        cipher.setAuthTag(tag)
        const plain = Buffer.concat([cipher.update(Buffer.from(sealed.data,'base64')),cipher.final()]).toString('utf8')
        if (blindIndex(field,plain) !== sealed.index || (value !== undefined && value !== plain)) {
          throw new Error('Inconsistent snapshot. Stop for reconciliation.')
        }
        if (rollback) {
          result[field] = plain
          delete result[slot]
        }
      } else if (!rollback && value != null && value !== '') {
        if (typeof value !== 'string') throw new Error('Unexpected field type')
        const iv = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
        cipher.setAAD(aad)
        const data = Buffer.concat([cipher.update(value,'utf8'),cipher.final()])
        result[slot] = { version:1, keyId, iv:iv.toString('base64'), data:data.toString('base64'),
          tag:cipher.getAuthTag().toString('base64'), index:blindIndex(field,value) }
      }
    }
    return result
  }
  return { migrate: ticket => transform(ticket,false), rollback: ticket => transform(ticket,true), blindIndex }
}
