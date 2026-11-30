// Sample messages with odd MIME, charsets and HTML (plan #spec-read).
// The fake MailStore can load every *.eml file in this directory into INBOX.
// Tests load them with fixture(name).

import { readFileSync } from 'node:fs'

export const FIXTURES = Object.freeze({
  'plain.eml': 'UTF-8 text with quotes',
  'html-hostile.eml': 'HTML with scripts, forms, frames, meta refresh, remote CSS and remote images',
  'cid-image.eml': 'multipart/related with a cid: image, a PDF and an image attachment, X-Priority 1',
  'charset-unknown.eml': 'an unknown charset that falls back to windows-1252',
  'latin1-qp.eml': 'ISO-8859-1, quoted-printable, RFC 2047 headers',
  'receipt.eml': 'Disposition-Notification-To and Importance: high',
  'list.eml': 'List-* headers',
  'nested.eml': 'nested multipart, message/rfc822, RFC 2231 file name, an HTML attachment, groups, a broken Cc',
  'broken.eml': 'a bad Date, a broken From and no closing boundary'
})

export function fixture(name) {
  return new Uint8Array(readFileSync(new URL(name, import.meta.url)))
}
