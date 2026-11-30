// Settings for the real adapters. Core passes them as config to the
// factories in index.js. Every key is optional:
//
//   imap:  { host: '127.0.0.1', port: 143, secure: false, starttls: false, tls: {}, timeout: 60000,
//            idleClose: 60000 (log out the main connection after this many ms without a request; 0: never) }
//   smtp:  { host: '127.0.0.1', port: 10587, starttls: false, name: 'localhost', tls: {}, timeout: 60000 }
//   sieve: { host: '127.0.0.1', port: 4190, starttls: false, tls: {}, timeout: 15000, loginTimeout: 5000 }
//
// Every service is on loopback without TLS: Dovecot IMAP on 127.0.0.1:143,
// ManageSieve on 127.0.0.1:4190, and boomail's own Postfix submission
// service on 127.0.0.1:10587, which allows AUTH PLAIN without TLS because it
// listens only on loopback. Set smtp.starttls to true for a submission
// service that requires STARTTLS (such as port 587).
//   folders: { sent: 'INBOX.Sent', drafts: 'INBOX.Drafts', trash: 'INBOX.Trash', spam: 'Spam' }
//   (Spam is top-level on the real server: SquirrelMail used it, and the global Sieve rule files into "Spam".)
//   log(message, error)   optional logger
//
// tls holds node:tls options, for example { rejectUnauthorized: false } or
// { servername: 'example.com' } when the certificate does not name
// 127.0.0.1. Tests add connect(opts) and upgrade(socket) to each protocol
// section to use fake sockets.

export const DEFAULT_CONFIG = Object.freeze({
  imap: Object.freeze({ host: '127.0.0.1', port: 143, secure: false, starttls: false }),
  smtp: Object.freeze({ host: '127.0.0.1', port: 10587, starttls: false, name: 'localhost' }),
  sieve: Object.freeze({ host: '127.0.0.1', port: 4190, starttls: false }),
  folders: Object.freeze({ sent: 'INBOX.Sent', drafts: 'INBOX.Drafts', trash: 'INBOX.Trash', spam: 'Spam' })
})

const section = (config, name) => ({ ...DEFAULT_CONFIG[name], ...(config?.[name] || {}), log: config?.log })

export const imapOptions = config => section(config, 'imap')
export const smtpOptions = config => section(config, 'smtp')
export const sieveOptions = config => section(config, 'sieve')

export function folderConfig(config) {
  return { ...DEFAULT_CONFIG.folders, ...(config?.folders || {}) }
}
