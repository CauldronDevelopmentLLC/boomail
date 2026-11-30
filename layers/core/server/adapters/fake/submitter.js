// In-memory Submitter (shared/adapters.js, SUBMITTER). Acts like Postfix
// with reject_sender_login_mismatch: the From must be an address the login
// owns (config.json "owns", where "@domain" or "*@domain" is a wildcard).
// Accepted mail is recorded in world.outbox and the user's sent list, and
// is delivered to the INBOX of any fake user who owns a recipient.

import { BoomailError } from '#shared/errors.js'
import { isEmail } from '#shared/schema.js'
import { worldFor, newMessage, notify } from './world.js'

export async function createSubmitter({ user, password, config = {} } = {}) {
  const world = worldFor(config)
  const u = world.login(user, password)
  return submitterFor(world, u)
}

let queueId = 0

export function submitterFor(world, u) {
  let closed = false
  const refusedDomains = (world.config.refusedDomains || ['refused.example']).map(x => x.toLowerCase())

  return {
    async send({ from, to, raw } = {}) {
      if (closed) throw new BoomailError('MAIL_SERVER', 'The connection is closed.')
      if (!(raw instanceof Uint8Array)) throw new BoomailError('BAD_REQUEST', 'raw must be a Uint8Array.')
      if (raw.length > world.maxMessageSize) {
        throw new BoomailError('TOO_LARGE', 'The message is too large.', { detail: { reply: '552 5.3.4 Message size exceeds fixed limit' } })
      }
      const sender = String(from || '').trim()
      if (!isEmail(sender) || !world.owns(u.name, sender)) {
        const reply = `553 5.7.1 <${sender}>: Sender address rejected: not owned by user ${u.name}`
        throw new BoomailError('SENDER_REFUSED', 'The mail server refused the From address.', { detail: { reply } })
      }
      const rcpts = Array.isArray(to) ? to.map(x => String(x).trim()) : []
      if (!rcpts.length) throw new BoomailError('RECIPIENT_REFUSED', 'There are no recipients.', { detail: { address: '' } })
      for (const address of rcpts) {
        const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase()
        if (!isEmail(address) || refusedDomains.includes(domain)) {
          const reply = `554 5.7.1 <${address}>: Recipient address rejected: Access denied`
          throw new BoomailError('RECIPIENT_REFUSED', `The mail server refused ${address}.`, { detail: { address, reply } })
        }
      }
      const id = `FAKE${String(++queueId).padStart(6, '0')}`
      const record = { id, user: u.name, from: sender, to: [...rcpts], raw: raw.slice(), at: new Date().toISOString() }
      world.outbox.push(record)
      u.sent.push(record)
      if (world.config.deliverLocal !== false) {
        const done = new Set()
        for (const address of rcpts) {
          for (const name of world.recipients(address)) {
            if (done.has(name)) continue
            done.add(name)
            const r = world.user(name)
            const inbox = r?.folders.get('INBOX')
            if (!inbox) continue
            const m = newMessage(inbox, raw, { date: new Date() })
            notify(r, 'new', 'INBOX', [m.uid])
          }
        }
      }
      return { accepted: [...rcpts], response: `250 2.0.0 Ok: queued as ${id}` }
    },

    async close() {
      closed = true
    }
  }
}
