// The real Submitter (shared/adapters.js, SUBMITTER) on boomail's SMTP
// client. It sends as the user through the local Postfix submission service on
// 127.0.0.1:10587 (loopback only, AUTH PLAIN without TLS). The
// envelope sender is the From address; Postfix refuses an address the login
// does not own (SENDER_REFUSED). Build the message with
// layers/core/server/protocols/mime.js.

import { BoomailError } from '#shared/errors.js'
import { SmtpClient } from '../../protocols/smtp.js'
import { smtpOptions } from './config.js'

export class RealSubmitter {
  constructor({ user, password, config = {} }) {
    this.options = { ...smtpOptions(config), user, password }
    this.smtp = null
    this.closed = false
  }

  async send({ from, to, raw }) {
    if (this.closed) throw new BoomailError('MAIL_SERVER', 'The submitter is closed.')
    if (!this.smtp) this.smtp = new SmtpClient(this.options)
    return this.smtp.send({ from, to, raw })
  }

  async close() {
    if (this.closed) return null
    this.closed = true
    await this.smtp?.quit().catch(() => {})
    return null
  }
}

// Resolves to a Submitter. It connects to Postfix on the first send and
// reconnects when Postfix drops an idle connection.
export async function createSubmitter(opts) {
  return new RealSubmitter(opts)
}
