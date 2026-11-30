// Safe senders: mail from these skips the Spam folder (plan "Spam whitelists").
// Pure: no I/O. Used by the filters layer (the Filters page and the
// collection of people the user wrote to) and by tests.
//
// boomail keeps one personal Sieve script per user, "boomail-safe", never
// active. The global spam rule (deploy/dovecot/sieve/before.d) includes it
// with :personal :optional, together with the site-wide list (a global
// script), and skips Spam when either set the global variable
// boomail_safe to "1" and rspamd found no DMARC failure. The user's own
// filters still run on that mail.
//
// Like the "boomail" script, the lists sit at the top in "# boomail-safe:"
// comment lines (base64 JSON), and boomail never parses the Sieve below:
//   { v: 1, entries: ['ann@example.com', '@example.org'],
//     contacts: ['bo@example.net'], scanned: { 'INBOX.Sent': { uidValidity, uid } } }
// entries: what the user typed on the Filters page (an address or @domain).
// contacts: people the user wrote to, newest last, collected by boomail.
// scanned: per Sent folder, the last uid read, so a scan reads only new mail.

import { toBase64, fromBase64, quote } from './sieve.js'

export const SAFE_SCRIPT = 'boomail-safe'
export const SAFE_VARIABLE = 'boomail_safe'
export const SAFE_HEADER = '# boomail-safe: '
export const SAFE_FORMAT = 1
// Kept under Dovecot's 1 MB script limit with room to spare.
export const MAX_ENTRIES = 2000
export const MAX_CONTACTS = 10000
const CHUNK = 76
const EOL = '\r\n'

const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
const LOCAL = /^[^\s<>()@,;:"\\[\]]+$/

// "Ann <ANN@Example.com>" -> "ann@example.com"; "@Example.org" or
// "example.org" -> "@example.org"; anything else -> null.
export function normalizeEntry(text) {
  let v = String(text ?? '').trim().toLowerCase()
  const angle = /<([^>]*)>/.exec(v)
  if (angle) v = angle[1].trim()
  v = v.replace(/^mailto:/, '')
  const at = v.lastIndexOf('@')
  const local = at > 0 ? v.slice(0, at) : ''
  const domain = at >= 0 ? v.slice(at + 1) : v
  // RFC 5321 limits: 64 for the local part, 253 for the domain, 254 in all.
  // A longer "address" (a mangled header) is not one.
  if (local.length > 64 || domain.length > 253 || local.length + domain.length + 1 > 254) return null
  if (!DOMAIN.test(domain)) return null
  if (at > 0) return LOCAL.test(local) ? `${local}@${domain}` : null
  return `@${domain}`
}

export const emptySafe = () => ({ v: SAFE_FORMAT, entries: [], contacts: [], scanned: {} })

// The lists from the script's comment lines, or null when there are none
// or they cannot be read.
export function readSafe(script) {
  if (typeof script !== 'string') return null
  let b64 = ''
  for (const line of script.split(/\r?\n/)) {
    if (!line.startsWith(SAFE_HEADER)) break
    b64 += line.slice(SAFE_HEADER.length).trim()
  }
  if (!b64) return null
  try {
    const doc = JSON.parse(fromBase64(b64))
    if (!doc || doc.v !== SAFE_FORMAT) return null
    const list = (a, max) => (Array.isArray(a) ? a.map(normalizeEntry).filter(Boolean).slice(-max) : [])
    const scanned = doc.scanned && typeof doc.scanned === 'object' && !Array.isArray(doc.scanned) ? doc.scanned : {}
    return {
      v: SAFE_FORMAT,
      entries: [...new Set(list(doc.entries, MAX_ENTRIES))],
      contacts: [...new Set(list(doc.contacts, MAX_CONTACTS).filter(e => !e.startsWith('@')))],
      scanned: Object.fromEntries(Object.entries(scanned).filter(([, x]) =>
        x && Number.isInteger(x.uidValidity) && Number.isInteger(x.uid)).map(([k, x]) => [k, { uidValidity: x.uidValidity, uid: x.uid }]))
    }
  } catch {
    return null
  }
}

// The Sieve script for the lists. Addresses and domains are tested apart:
// address :all for whole addresses, address :domain for domains (exact:
// @example.org does not cover mail.example.org).
export function generateSafe(doc) {
  const d = { ...emptySafe(), ...doc }
  const json = JSON.stringify({ v: SAFE_FORMAT, entries: d.entries, contacts: d.contacts, scanned: d.scanned })
  const b64 = toBase64(json)
  const lines = []
  for (let i = 0; i < b64.length; i += CHUNK) lines.push(SAFE_HEADER + b64.slice(i, i + CHUNK))
  lines.push('# Written by boomail: the senders whose mail skips the Spam folder. The global spam rule includes it.')
  lines.push('# Edit the list on the Filters page; changes made here are lost.')
  lines.push(...safeRules([...d.entries, ...d.contacts]))
  return lines.join(EOL) + EOL
}

// The Sieve lines that set the global variable when the From is one of the
// entries (normalised addresses and @domains; each once, in order). The
// user's script and the site-wide list (deploy/safe-senders-site.js) both
// use them.
export function safeRules(entries) {
  const all = [...new Set(entries)]
  const addresses = all.filter(e => !e.startsWith('@'))
  const domains = all.filter(e => e.startsWith('@')).map(e => e.slice(1))
  const list = items => '[' + items.map(quote).join(', ') + ']'
  const lines = ['require ["variables", "include"];', `global "${SAFE_VARIABLE}";`]
  if (addresses.length) lines.push(`if address :all :is "from" ${list(addresses)} { set "${SAFE_VARIABLE}" "1"; }`)
  if (domains.length) lines.push(`if address :domain :is "from" ${list(domains)} { set "${SAFE_VARIABLE}" "1"; }`)
  return lines
}

// Adds addresses the user wrote to. own(address) is true for the user's own
// addresses, which are never added. Returns { doc, added }.
export function addContacts(doc, addresses, own = () => false) {
  const have = new Set(doc.contacts)
  const add = []
  for (const a of addresses) {
    const e = normalizeEntry(a)
    if (!e || e.startsWith('@') || have.has(e) || own(e)) continue
    have.add(e)
    add.push(e)
  }
  if (!add.length) return { doc, added: 0 }
  return { doc: { ...doc, contacts: [...doc.contacts, ...add].slice(-MAX_CONTACTS) }, added: add.length }
}
