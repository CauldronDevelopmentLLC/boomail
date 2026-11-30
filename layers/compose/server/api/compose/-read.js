// Reads the message that compose answers or forwards, with postal-mime.
// The leading "-" keeps Nuxt from treating this file as a route.
//
//   const m = await composeReadMessage(rawBytes)
//   m.to -> [{ name, address }], m.text -> 'Hello', m.attachments -> [{ name, type, data }]

import PostalMime, { addressParser } from 'postal-mime'
import { htmlToText } from '#layers/core/server/utils/html-to-text.js'

// HTML-only mail as quote text: no link hosts or bullets (closest to the
// old output), but hidden text (preheaders, tracking filler) is dropped.
const HTML_QUOTE = { linkHosts: false, bullets: false, dropHidden: true }

// postal-mime address objects -> [{ name, address }], groups flattened.
function flat(list) {
  const out = []
  for (const a of list || []) {
    if (a.group) out.push(...flat(a.group))
    else if (a.address) out.push({ name: a.name || '', address: a.address })
  }
  return out
}

const one = v => (v ? (Array.isArray(v) ? v : [v]) : [])
const ids = v => String(v || '').match(/<[^<>\s]+>/g) || []


// raw: Uint8Array of a whole RFC 822 message.
export async function composeReadMessage(raw) {
  const m = await PostalMime.parse(raw, { rfc822Attachments: true })
  const headers = m.headers || []
  const addrs = key => flat(headers.filter(h => h.key === key).flatMap(h => addressParser(h.value)))
  const date = m.date ? new Date(m.date) : null
  return {
    from: flat(one(m.from)),
    to: flat(m.to),
    cc: flat(m.cc),
    bcc: flat(m.bcc),
    replyTo: flat(m.replyTo),
    xOriginalTo: addrs('x-original-to'),
    deliveredTo: addrs('delivered-to'),
    subject: m.subject || '',
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    messageId: ids(m.messageId)[0] || null,
    inReplyTo: ids(m.inReplyTo)[0] || null,
    references: ids(m.references),
    text: typeof m.text === 'string' ? m.text.replace(/\r\n/g, '\n') : m.html ? htmlToText(m.html, HTML_QUOTE) : '',
    attachments: (m.attachments || []).map((a, i) => ({
      name: a.filename || `attachment-${i + 1}${a.mimeType === 'message/rfc822' ? '.eml' : ''}`,
      type: a.mimeType || 'application/octet-stream',
      data: a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content)
    }))
  }
}
