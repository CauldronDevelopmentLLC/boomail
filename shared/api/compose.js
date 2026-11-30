// Compose, uploads, drafts and send (layer compose).
// To, Cc and Bcc are the text the user typed, comma separated. The server
// parses them and answers BAD_REQUEST with field "to", "cc" or "bcc".

import * as s from '../schema.js'
import { endpoint, folderPath, uid, id, priority, isoDate } from './common.js'
import { identity } from '../prefs/identities.js'

export const MODES = Object.freeze(['new', 'reply', 'reply-all', 'forward', 'forward-attachment', 'draft', 'edit-as-new'])

export const attachment = s.object({
  id,
  name: s.string({ min: 1, max: 1000 }),
  size: s.number({ int: true, min: 0 }),
  type: s.string({ max: 200 })
})

const recipients = s.string({ max: 20000 })

// The message the user is writing. Used by drafts and send.
export const draft = s.object({
  from: s.email({ empty: true }), // a real address; '' while the user has not typed the name part of a wildcard entry. Send and draft saves need a full address.
  to: recipients,
  cc: recipients,
  bcc: recipients,
  subject: s.string({ max: 2000 }),
  body: s.string({ max: 10000000 }), // plain text
  attachments: s.array(id, { max: 500 }), // upload ids
  priority,
  requestMdn: s.boolean(),
  inReplyTo: s.nullable(s.string({ max: 2000 })),
  references: s.array(s.string({ max: 2000 }), { max: 1000 }),
  // The message this one answers or forwards. Send sets \Answered or $Forwarded on it.
  source: s.nullable(s.object({ folder: folderPath, uid, mode: s.oneOf(MODES) }))
})

export const init = endpoint({
  id: 'compose.init', method: 'GET', path: '/api/compose/init', layer: 'compose',
  doc: 'Prefilled compose for each mode. Picks From by the reply rules, adds the signature and the quote. ' +
    'Forward, draft and edit-as-new modes add the original attachments as uploads.',
  query: s.object({
    mode: s.optional(s.oneOf(MODES), 'new'),
    folder: s.optional(folderPath),
    uid: s.optional(uid),
    to: s.optional(s.string({ max: 2000 })), // a mailto: or list-action address
    // Mode new only (mailing-list mailto: links); they win over the mailto's own.
    subject: s.optional(s.string({ max: 998 })),
    body: s.optional(s.string({ max: 10000 }))
  }),
  response: s.object({
    draftId: id,
    identities: s.array(identity),
    identity: s.number({ int: true, min: 0 }), // index of the chosen entry
    message: draft,
    attachments: s.array(attachment),
    // Where the signature block sits in message.body, so a From change can
    // swap it. null when there is no signature.
    signature: s.nullable(s.object({
      start: s.number({ int: true, min: 0 }),
      end: s.number({ int: true, min: 0 })
    })),
    maxBytes: s.number({ int: true, min: 1 }) // the encoded size limit (40 MB)
  })
})

export const upload = endpoint({
  id: 'compose.upload', method: 'POST', path: '/api/attachments', layer: 'compose',
  doc: 'Upload many files in one multipart request (field name "files"). Returns one entry per file, in order.',
  bodyType: 'multipart',
  response: s.object({ attachments: s.array(attachment) })
})

export const removeUpload = endpoint({
  id: 'compose.removeUpload', method: 'DELETE', path: '/api/attachments/:id', layer: 'compose',
  doc: 'Remove one upload. Returns 204.',
  params: s.object({ id }),
  responseType: 'none'
})

export const saveDraft = endpoint({
  id: 'compose.saveDraft', method: 'PUT', path: '/api/drafts/:id', layer: 'compose',
  doc: 'Save the draft to the Drafts folder and remove the previous copy. The UI calls it every 30 s while the text changes.',
  params: s.object({ id }),
  body: draft,
  response: s.object({ folder: folderPath, uid: s.nullable(uid), savedAt: isoDate })
})

export const discardDraft = endpoint({
  id: 'compose.discardDraft', method: 'DELETE', path: '/api/drafts/:id', layer: 'compose',
  doc: 'Discard: delete the saved draft for good (expunge, not Trash; user decision), and the draft the user opened from Drafts (folder, uid). Returns 204.',
  params: s.object({ id }),
  query: s.object({ folder: s.optional(folderPath), uid: s.optional(uid) }),
  responseType: 'none'
})

export const send = endpoint({
  id: 'compose.send', method: 'POST', path: '/api/send', layer: 'compose',
  doc: 'Build MIME, submit over SMTP AUTH, append to Sent, delete the draft, flag the source, remove uploads. ' +
    'SENDER_REFUSED when the mail server refuses From. Nothing goes to Sent when SMTP fails.',
  body: s.object({ draftId: id, message: draft }),
  response: s.object({ messageId: s.string({ min: 1, max: 2000 }) })
})
