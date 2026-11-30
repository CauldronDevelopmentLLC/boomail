// Builds a read receipt (RFC 8098 multipart/report) for one message.
// The leading "-" keeps Nitro from treating this file as a route.

import { randomBytes } from 'node:crypto'

const noBreaks = v => String(v ?? '').replace(/[\r\n\0]+/g, ' ').trim()

// RFC 2047 B-encoding for non-ASCII header text.
export function encodeWord(text) {
  const t = noBreaks(text)
  if (!/[^\x20-\x7e]/.test(t)) return t
  const bytes = Buffer.from(t, 'utf8')
  const words = []
  // Keep each encoded word under 75 chars: 45 bytes -> 60 base64 chars.
  for (let i = 0; i < bytes.length;) {
    let end = Math.min(i + 45, bytes.length)
    while (end < bytes.length && end > i && (bytes[end] & 0xc0) === 0x80) end--
    words.push(`=?UTF-8?B?${bytes.subarray(i, end).toString('base64')}?=`)
    i = end
  }
  return words.join('\r\n ')
}

export function formatAddress({ name, address }) {
  const a = noBreaks(address).replace(/[<>,;"\s]/g, '')
  const n = noBreaks(name)
  if (!n) return `<${a}>`
  const shown = /[^\x20-\x7e]/.test(n) ? encodeWord(n) : `"${n.replace(/["\\]/g, '\\$&')}"`
  return `${shown} <${a}>`
}

const domainOf = a => (a.split('@')[1] || 'boomail.invalid').replace(/[^A-Za-z0-9.-]/g, '') || 'boomail.invalid'

function wrapBase64(buf) {
  return buf.toString('base64').replace(/.{76}/g, '$&\r\n')
}

// Picks the From address for the receipt: the identity the message was sent
// to, else the default identity, else the login. identities is the
// per-address list from expand() in shared/prefs/identities.js.
export function pickSender(identities, recipients, user) {
  const rcpts = recipients.map(r => r.address.toLowerCase()).filter(Boolean)
  for (const id of identities) {
    const e = id.email.toLowerCase()
    if (e.startsWith('*@')) {
      const hit = rcpts.find(r => r.endsWith(e.slice(1)))
      if (hit) return { name: id.name, address: hit }
    } else if (rcpts.includes(e)) return { name: id.name, address: id.email }
  }
  const def = identities.find(i => i.default && !i.email.startsWith('*@')) || identities.find(i => !i.email.startsWith('*@'))
  if (def) return { name: def.name, address: def.email }
  return { name: '', address: user }
}

// msg: the mail.get response for the original. from: { name, address }.
// Returns { raw: Uint8Array, to: address }.
export function buildMdn({ msg, from, now = new Date(), userAgent = 'boomail' }) {
  const to = msg.mdn.to
  const boundary = `bm-mdn-${randomBytes(12).toString('hex')}`
  const domain = domainOf(from.address)
  const subject = encodeWord(`Read: ${msg.subject}`)
  const shownTo = msg.to.map(a => a.address).filter(Boolean).join(', ')
  const sentOn = new Date(msg.date).toUTCString()
  const text = [
    `This is a read receipt for the message sent on ${sentOn}` + (shownTo ? ` to ${shownTo}` : '') + '.',
    '',
    `Subject: ${noBreaks(msg.subject)}`,
    '',
    `It was displayed on ${now.toUTCString()}. This does not mean that it was read or understood.`,
    ''
  ].join('\r\n')

  const head = [
    `From: ${formatAddress(from)}`,
    `To: ${formatAddress(to)}`,
    `Subject: ${subject}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomBytes(16).toString('hex')}@${domain}>`
  ]
  if (msg.messageId) {
    head.push(`In-Reply-To: ${noBreaks(msg.messageId)}`)
    head.push(`References: ${[...msg.references, msg.messageId].map(noBreaks).join(' ')}`)
  }
  head.push(
    'Auto-Submitted: auto-replied',
    'MIME-Version: 1.0',
    `Content-Type: multipart/report; report-type=disposition-notification; boundary="${boundary}"`
  )

  const report = [
    `Reporting-UA: ${userAgent}`,
    `Final-Recipient: rfc822;${noBreaks(from.address)}`
  ]
  if (msg.messageId) report.push(`Original-Message-ID: ${noBreaks(msg.messageId)}`)
  report.push('Disposition: manual-action/MDN-sent-manually; displayed', '')

  const body = [
    ...head, '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64', '',
    wrapBase64(Buffer.from(text, 'utf8')),
    `--${boundary}`,
    'Content-Type: message/disposition-notification', '',
    ...report,
    `--${boundary}--`, ''
  ].join('\r\n')
  return { raw: new TextEncoder().encode(body), to: to.address }
}
