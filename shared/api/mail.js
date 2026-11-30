// Message list, reader, actions and read receipts (layer mail).

import * as s from '../schema.js'
import {
  endpoint, folderPath, uid, uidValidity, isoDate, address, addressList, flags,
  sortField, sortDir, priority, shortText
} from './common.js'

// One row of the message list. Built from ENVELOPE, FLAGS, RFC822.SIZE,
// INTERNALDATE and the Content-Type header (no BODYSTRUCTURE).
// attachment: the message is multipart/mixed, as SquirrelMail shows "+".
export const summary = s.object({
  uid,
  from: addressList,
  to: addressList,
  cc: addressList,
  subject: s.string({ max: 10000 }),
  date: isoDate, // the Date header, or INTERNALDATE when it is missing or broken
  size: s.number({ int: true, min: 0 }),
  flags,
  attachment: s.optional(s.boolean(), false),
  depth: s.number({ int: true, min: 0, max: 1000 }) // thread depth; 0 when not threaded
})

export const page = s.object({
  folder: folderPath,
  uidValidity,
  total: s.number({ int: true, min: 0 }),
  page: s.number({ int: true, min: 1 }),
  size: s.number({ int: true, min: 1 }),
  threaded: s.boolean(),
  messages: s.array(summary)
})

export const listQuery = s.object({
  folder: folderPath,
  sort: s.optional(sortField, 'date'),
  dir: s.optional(sortDir, 'desc'),
  page: s.optional(s.number({ int: true, min: 1, coerce: true }), 1),
  size: s.optional(s.number({ int: true, min: 10, max: 1000, coerce: true }), 50),
  thread: s.optional(s.boolean({ coerce: true }), false),
  // Quick filter from the list toolbar box: Subject, From or To contains q.
  q: s.optional(s.string({ max: 1000 }), '')
})

export const list = endpoint({
  id: 'mail.list', method: 'GET', path: '/api/messages', layer: 'mail',
  doc: 'Message list. Uses server SORT and THREAD=REFERENCES. q filters by Subject, From or To on the server.',
  query: listQuery,
  response: page
})

const messageRef = s.object({ folder: folderPath, uid })

export const part = s.object({
  part: s.string({ min: 1, max: 100 }), // part id for /api/message/part
  filename: s.string({ max: 1000 }),
  contentType: s.string({ max: 200 }),
  size: s.number({ int: true, min: 0 }),
  inline: s.boolean(), // shown below the body (images) or referenced by cid:
  contentId: s.nullable(s.string({ max: 1000 }))
})

export const message = s.object({
  folder: folderPath,
  uid,
  uidValidity,
  messageId: s.nullable(s.string({ max: 2000 })),
  inReplyTo: s.nullable(s.string({ max: 2000 })),
  references: s.array(s.string({ max: 2000 }), { max: 1000 }),
  from: addressList,
  to: addressList,
  cc: addressList,
  replyTo: addressList,
  date: isoDate,
  // The sender's UTC offset in minutes, from the Date header; null when it
  // has no zone (the reader then shows only the user's time).
  dateOffset: s.nullable(s.number({ int: true, min: -1439, max: 1439 })),
  subject: s.string({ max: 10000 }),
  priority,
  flags,
  show: s.oneOf(['html', 'text']), // 'html' when the message has HTML, else 'text'
  html: s.nullable(s.string()), // as sent; the browser cleans it before display
  text: s.nullable(s.string()),
  charsetNotice: s.nullable(shortText), // set when an unknown charset fell back to windows-1252
  parts: s.array(part, { max: 1000 }),
  list: s.object({ // List-* headers, as URLs
    id: s.nullable(shortText),
    post: s.nullable(shortText),
    help: s.nullable(shortText),
    subscribe: s.nullable(shortText),
    unsubscribe: s.nullable(shortText),
    archive: s.nullable(shortText),
    owner: s.nullable(shortText)
  }),
  mdn: s.nullable(s.object({ to: address })) // Disposition-Notification-To, when unanswered
})

export const get = endpoint({
  id: 'mail.get', method: 'GET', path: '/api/message', layer: 'mail',
  doc: 'Headers, HTML as sent (the browser cleans it), text, parts, list headers and the read receipt request.',
  query: messageRef,
  response: message
})

export const source = endpoint({
  id: 'mail.source', method: 'GET', path: '/api/message/source', layer: 'mail',
  doc: 'Raw RFC 822 source as text/plain.',
  query: messageRef,
  responseType: 'text'
})

export const partBytes = endpoint({
  id: 'mail.part', method: 'GET', path: '/api/message/part', layer: 'mail',
  doc: 'Attachment or inline image bytes, with its Content-Type. download=1 adds Content-Disposition: attachment.',
  query: s.object({
    folder: folderPath, uid, part: s.string({ min: 1, max: 100 }),
    download: s.optional(s.boolean({ coerce: true }), false)
  }),
  responseType: 'bytes'
})

export const ACTIONS = Object.freeze(['move', 'copy', 'delete', 'seen', 'unseen', 'flag', 'unflag'])

export const actions = endpoint({
  id: 'mail.actions', method: 'POST', path: '/api/messages/actions', layer: 'mail',
  doc: 'Act on messages. move and copy need target. delete moves to Trash (in Trash it removes them). ' +
    'next and previous are the neighbours of the last uid in the given sort order, for Delete and next.',
  body: s.object({
    folder: folderPath,
    uids: s.array(uid, { min: 1, max: 10000 }),
    action: s.oneOf(ACTIONS),
    target: s.optional(folderPath),
    sort: s.optional(sortField, 'date'),
    dir: s.optional(sortDir, 'desc'),
    thread: s.optional(s.boolean(), false)
  }),
  response: s.object({
    count: s.number({ int: true, min: 0 }),
    next: s.nullable(uid),
    previous: s.nullable(uid)
  })
})

// Download: at most EXPORT_MAX messages and EXPORT_MAX_BYTES of raw mail per
// file, so the browser can hold the file in memory.
export const EXPORT_MAX = 1000
export const EXPORT_MAX_BYTES = 500 * 1024 * 1024

export const exportMessages = endpoint({
  id: 'mail.export', method: 'POST', path: '/api/messages/export', layer: 'mail',
  doc: `The messages as one gzipped mboxrd file (application/gzip), uids grouped by folder. At most ${EXPORT_MAX} ` +
    'messages; TOO_LARGE when their raw size is over EXPORT_MAX_BYTES. Missing uids are left out. Does not set \\Seen.',
  body: s.object({
    folders: s.array(s.object({ folder: folderPath, uids: s.array(uid, { min: 1, max: EXPORT_MAX }) }), { min: 1, max: EXPORT_MAX })
  }),
  responseType: 'bytes'
})

export const mdn = endpoint({
  id: 'mail.mdn', method: 'POST', path: '/api/mdn', layer: 'mail',
  doc: 'Send a read receipt (multipart/report) for a message and set $MDNSent. Only when the user clicks Send receipt. Returns 204.',
  body: messageRef,
  responseType: 'none'
})
