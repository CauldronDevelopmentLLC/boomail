// Test doubles for the send and draft routes: a small in-memory MailStore,
// a recording Submitter and the prefs with two identities.

import { defaultPrefs } from '#shared/prefs/index.js'
import { BoomailError } from '#shared/errors.js'
import { migrate } from '#shared/prefs/identities.js'

// The prefs section: each address with its own name and signature.
export const IDENTITIES = {
  addresses: [
    { email: 'jo@labs.example', name: 'Jo Example', signature: '-- \nJo', replyTo: '', default: true },
    { email: '*@jo.example.com', name: 'Jo Quotes', signature: '' },
    { email: 'jo@example.com', name: 'Jo C', replyTo: 'replies@example.com', signature: '' }
  ]
}

// identities: the section, or an older shape (migrated as the prefs store does).
export function prefsWith(identities = IDENTITIES) {
  return { ...defaultPrefs(), identities: migrate(identities) }
}

const FOLDERS = [
  ['INBOX', 'inbox'], ['INBOX.Drafts', 'drafts'], ['INBOX.Sent', 'sent'], ['INBOX.Trash', 'trash'], ['Lists', null]
]

export function createStore() {
  const boxes = Object.fromEntries(FOLDERS.map(([p]) => [p, new Map()]))
  let next = 100
  const log = []
  const state = { failExpunge: 0 } // make the next n expunges fail
  const box = folder => {
    if (!boxes[folder]) throw new BoomailError('NOT_FOUND', `No folder ${folder}.`)
    return boxes[folder]
  }
  const impl = {
    async listFolders() {
      return {
        delimiter: '.',
        folders: FOLDERS.map(([path, role]) => ({
          path, name: path.split('.').pop(), parent: path.includes('.') ? path.split('.')[0] : null,
          level: path.split('.').length - 1, role, total: boxes[path].size, unseen: 0, subscribed: true, noSelect: false
        }))
      }
    },
    async appendMessage(folder, raw, { flags = [] } = {}) {
      const uid = next++
      box(folder).set(uid, { raw, flags: [...flags] })
      log.push(['append', folder, uid])
      return { uid, uidValidity: 1 }
    },
    async fetchMessage(folder, uid) {
      const m = box(folder).get(uid)
      if (!m) throw new BoomailError('NOT_FOUND', 'No such message.')
      return { uid, uidValidity: 1, flags: m.flags, size: m.raw.length, internalDate: '2026-11-16T10:00:00Z', raw: m.raw }
    },
    async moveMessages(folder, uids, target) {
      const out = []
      for (const uid of uids) {
        const m = box(folder).get(uid)
        if (!m) throw new BoomailError('NOT_FOUND', 'No such message.')
        box(folder).delete(uid)
        const n = next++
        box(target).set(n, m)
        out.push(n)
      }
      log.push(['move', folder, uids, target])
      return { uids: out }
    },
    async expungeMessages(folder, uids) {
      if (state.failExpunge > 0) {
        state.failExpunge--
        throw new BoomailError('MAIL_SERVER', 'IMAP failed.')
      }
      for (const uid of uids) {
        if (!box(folder).has(uid)) throw new BoomailError('NOT_FOUND', 'No such message.')
        box(folder).delete(uid)
      }
      log.push(['expunge', folder, uids])
    },
    async deleteMessages(folder, uids) {
      for (const uid of uids) box(folder).delete(uid)
      log.push(['delete', folder, uids])
    },
    async setFlags(folder, uids, { add = [], remove = [] }) {
      for (const uid of uids) {
        const m = box(folder).get(uid)
        if (!m) throw new BoomailError('NOT_FOUND', 'No such message.')
        m.flags = [...new Set([...m.flags.filter(f => !remove.includes(f)), ...add])]
      }
      log.push(['flags', folder, uids, add])
    }
  }
  return { boxes, impl, log, state }
}

export function createSubmitter({ refuse = null, refuseRecipient = null } = {}) {
  const sent = []
  const impl = {
    async send({ from, to, raw }) {
      if (refuse && from === refuse) {
        throw new BoomailError('SENDER_REFUSED', 'Sender refused.', {
          detail: { reply: `553 5.7.1 <${from}>: Sender address rejected: not owned by user test@example.com` }
        })
      }
      if (refuseRecipient && to.includes(refuseRecipient)) {
        throw new BoomailError('RECIPIENT_REFUSED', 'Recipient refused.', { detail: { address: refuseRecipient, reply: '550 5.1.1 User unknown' } })
      }
      sent.push({ from, to, raw })
      return { accepted: to, response: '250 2.0.0 Ok: queued' }
    }
  }
  return { sent, impl }
}

export function draftMessage(over = {}) {
  return {
    from: 'jo@labs.example',
    to: 'Maria Rossi <maria@example.it>',
    cc: '',
    bcc: '',
    subject: 'Re: Quote for the spindle mount',
    body: 'Hi Maria,\n\nTen mounts next week works.\n',
    attachments: [],
    priority: 'normal',
    requestMdn: false,
    inReplyTo: null,
    references: [],
    source: null,
    ...over
  }
}
