// The header digest and the auth digest (plan #ai-headers, #ai-security).
//
//   headerDigest(raw, { authservId })    -> read_headers' digest
//   authDigestOf(list, { authservId })   -> the envelope's auth (authDigest)
//   allRawHeaders(list)                  -> { headers: [{ name, value }], truncated }
//
// raw is a header block as sent (CRLF, folding); list is rawHeaderList(raw).
//
// Trust. Headers are prepended on the way, so the top of the block is the
// newest. "Our first Received" is where the mail reached our server: walk
// the Received headers from the top while they are ours (the topmost always
// is: our MTA or LMTP wrote it; below it, ours when "by" is the authservId
// host) and their client is internal; the first one whose client is outside
// is the receiving hop. Internal is decided only from what our MTA wrote
// (the IP and the confirmed name in its comment), never from the HELO (see
// parseReceived). Everything above it was added by our own server;
// anything below it the sender could have written. So:
//   - Authentication-Results: only the topmost one above that hop whose
//     authserv-id is ours (site authservId). Lower or other ones are ignored.
//     Without authservId, no auth result is trusted.
//   - Spam headers (X-Spamd-Result, X-Rspamd-Score, X-Rspamd-Action, X-Spam,
//     X-Spam-Status): only the topmost of each, above that hop.
//   - No Received at all (mail we sent, a draft): nothing is trusted.
// From, Reply-To, Return-Path and the rest are claims; the warnings compare
// them. Header text is data: it is returned, never acted on.

import { addressParser } from 'postal-mime'
import { AUTH_RESULTS } from '#shared/ai-tools.js'
import { rawHeaderList, decodeHeaderText } from './mime.js'

const HEADER_VALUE_MAX = 2000
const HEADERS_MAX = 500
const SPAM_KEYS = ['x-spamd-result', 'x-rspamd-score', 'x-rspamd-action', 'x-spam', 'x-spam-status']

const clip = (v, n) => (v == null ? null : String(v).slice(0, n))
const listOf = raw => (Array.isArray(raw) ? raw : rawHeaderList(raw))
const firstValue = (list, key) => list.find(h => h.key === key)?.value ?? null

// Addresses of one header value -> [{ name, address }], groups flattened.
export function parseAddressList(value) {
  if (!value) return []
  let list
  try {
    list = addressParser(String(value))
  } catch {
    return [{ name: decodeHeaderText(value).slice(0, 1000), address: '' }]
  }
  const out = []
  const add = a => out.push({ name: decodeHeaderText(a.name).slice(0, 1000), address: decodeHeaderText(a.address).slice(0, 1000) })
  for (const a of list) {
    if (Array.isArray(a.group)) a.group.forEach(add)
    else add(a)
  }
  return out.filter(a => a.name || a.address)
}

const domainOf = addr => {
  const s = String(addr || '').trim().toLowerCase().replace(/^</, '').replace(/>$/, '')
  const at = s.lastIndexOf('@')
  if (at < 0) return ''
  const d = s.slice(at + 1)
  const end = d.search(/[>\s]/)
  return end < 0 ? d : d.slice(0, end)
}

// Addresses written in a display name: tokens split at spaces and
// punctuation, each tested whole (anchored, so no backtracking).
const NAMED_ADDRESS = /^[^@]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
function addressesIn(name) {
  return String(name || '').split(/[\s<>()"',;:]+/).map(t => trimDots(t).toLowerCase()).filter(t => NAMED_ADDRESS.test(t))
}

function trimDots(t) {
  let n = t.length
  while (n && t[n - 1] === '.') n--
  return t.slice(0, n)
}

// A rough organizational domain without a public suffix list: the last two
// labels, or three under a short second-level label (example.co.uk).
export function orgDomain(domain) {
  const labels = String(domain || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const sld = labels[labels.length - 2]
  const n = labels[labels.length - 1].length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or'].includes(sld) ? 3 : 2
  return labels.slice(-n).join('.')
}

// Drops (comments), nested, outside "quoted strings".
function stripComments(v) {
  let out = '', depth = 0, quoted = false
  for (let i = 0; i < v.length; i++) {
    const c = v[i]
    if (c === '\\' && i + 1 < v.length) { if (!depth) out += c + v[i + 1]; i++; continue }
    if (c === '"' && !depth) { quoted = !quoted; out += c; continue }
    if (!quoted && c === '(') { depth++; continue }
    if (!quoted && c === ')' && depth) { depth--; if (!depth) out += ' '; continue }
    if (!depth) out += c
  }
  return out
}

function splitOutsideQuotes(v, sep) {
  const out = []
  let cur = '', quoted = false
  for (let i = 0; i < v.length; i++) {
    const c = v[i]
    if (c === '\\' && i + 1 < v.length) { cur += c + v[++i]; continue }
    if (c === '"') quoted = !quoted
    if (c === sep && !quoted) { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  return out
}

// "a.b=c d = \"e f\"" -> ['a.b', '=', 'c', 'd', '=', '"e f"']. Each alternative
// consumes without backtracking; only the last unclosed quote rescans.
const tokens = p => p.match(/"[^"]*"|=|[^\s="]+/g) || []

// Authentication-Results -> { id, results: [{ method, result, props }] }.
export function parseAuthResults(value) {
  const parts = splitOutsideQuotes(stripComments(String(value || '')), ';').map(p => p.trim())
  const id = (parts.shift() || '').split(/\s+/)[0].toLowerCase()
  const results = []
  for (const p of parts) {
    const t = tokens(p)
    if (t.length < 3 || t[1] !== '=' || !/^[a-z0-9_.-]+$/i.test(t[0]) || !/^[a-z0-9_-]+$/i.test(t[2])) continue
    const props = {}
    for (let i = 3; i + 2 < t.length; i++) {
      if (t[i + 1] === '=' && t[i] !== '=' && t[i + 2] !== '=' && t[i].includes('.')) {
        props[t[i].toLowerCase()] = t[i + 2].startsWith('"') ? t[i + 2].slice(1, -1) : t[i + 2]
        i += 2
      }
    }
    results.push({ method: t[0].toLowerCase(), result: t[2].toLowerCase(), props })
  }
  return { id, results }
}

const authValue = r => {
  if (!r) return 'none'
  if (r === 'hardfail') return 'fail'
  return AUTH_RESULTS.includes(r) ? r : 'none'
}

// The comment our MTA writes at the end of the from part, found from the
// right so the client's HELO (the first word, attacker-controlled, and it
// may hold brackets or parentheses) cannot shift it:
//   Postfix   from HELO (RDNS [IP])      RDNS is "unknown" unless forward-confirmed
//             from HELO (RDNS [IP]:PORT)
//   Dovecot   from LHLO ([IP])           LMTP over TCP
//             from LHLO                  LMTP over a socket: no comment
//   Exim      from NAME ([IP] helo=HELO)
// -> { comment, before } or { comment: null } when the from part does not
// end with a balanced (...).
function trailingComment(from) {
  if (!from.endsWith(')')) return { comment: null, before: from }
  let depth = 0
  for (let i = from.length - 1; i >= 0; i--) {
    if (from[i] === ')') depth++
    else if (from[i] === '(' && --depth === 0) return { comment: from.slice(i + 1, -1), before: from.slice(0, i).trim() }
  }
  return { comment: null, before: from }
}

const IP = /^[0-9a-f:.]+$/
const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.?$/

// Received -> { from, helo, rdns, ip, local, by, date }.
//   from   the whole from part, as text (data only)
//   helo   the client's own name: never trusted
//   ip     the client IP our MTA wrote in the comment, or null
//   rdns   the forward-confirmed name in the comment, or null (also for
//          "unknown")
//   local  no comment at all: a hop with no network client (Dovecot LMTP
//          over a socket, Postfix pickup "by ... (Postfix, from userid N)",
//          "from localhost")
export function parseReceived(value) {
  const v = String(value || '')
  const semi = v.lastIndexOf(';')
  const date = semi >= 0 ? v.slice(semi + 1).trim() || null : null
  const head = semi >= 0 ? v.slice(0, semi) : v
  const byAt = head.search(/(^|\s)by\s/i)
  const from = /^\s*from\s/i.test(head) ? head.slice(0, byAt > 0 ? byAt : head.length).replace(/^\s*from\s+/i, '').trim() : ''
  const by = byAt >= 0 ? (/by\s+(\S+)/i.exec(head.slice(byAt))?.[1] || '').toLowerCase() : ''
  const { comment, before } = trailingComment(from)
  let ip = null, rdns = null
  if (comment !== null) {
    const open = comment.indexOf('[')
    const close = open < 0 ? -1 : comment.indexOf(']', open)
    if (close > open) {
      const a = comment.slice(open + 1, close).replace(/^ipv6:/i, '').toLowerCase()
      if (IP.test(a)) ip = a
    }
    const name = (open < 0 ? comment : comment.slice(0, open)).trim().toLowerCase()
    if (name && name !== 'unknown' && HOST.test(name)) rdns = name.replace(/\.$/, '')
  }
  const helo = (before.split(/\s/)[0] || '').toLowerCase() || null
  return { from, helo, rdns, ip, local: !!from && comment === null, by, date }
}

const isOurHost = (host, id) => !!id && !!host && (host === id || host.endsWith(`.${id}`))
const isLoopback = ip => /^127\./.test(ip) || ip === '::1' || ip === '0:0:0:0:0:0:0:1' || /^::ffff:127\./.test(ip)

// Internal only from what our MTA wrote: no from part or no comment (a
// local hop), a loopback IP, or a forward-confirmed name under authservId.
// Never the HELO. Private ranges (RFC 1918, ULA) are not internal: behind
// a NAT or a proxy every outside client can show up with one, and one
// wrong "internal" lets the walk reach the sender's forged headers.
function isInternal(rec, id) {
  if (!rec.from || rec.local) return true
  if (!rec.ip) return false
  return isLoopback(rec.ip) || (!!rec.rdns && isOurHost(rec.rdns, id))
}

// { boundary, hop }: the list index of our first Received (-1 when none)
// and the parsed hop where the mail came in (null when it never did).
export function receivedBoundary(list, authservId = '') {
  const id = String(authservId || '').toLowerCase()
  let boundary = -1, hop = null, n = 0
  for (let i = 0; i < list.length; i++) {
    if (list[i].key !== 'received') continue
    const rec = parseReceived(list[i].value)
    if (n > 0 && !isOurHost(rec.by, id)) break
    n++
    boundary = i
    if (!isInternal(rec, id)) { hop = rec; break }
  }
  return { boundary, hop }
}

function chooseDkim(dkims, fromOrg) {
  const pass = dkims.filter(r => r.result === 'pass')
  return pass.find(r => orgDomain(dkimDomainOf(r)) === fromOrg) || pass[0] || dkims[0] || null
}
const dkimDomainOf = r => (r?.props['header.d'] || domainOf(r?.props['header.i']) || '').toLowerCase() || null

function spamOf(list, boundary) {
  const top = {}
  for (let i = 0; i < boundary; i++) if (SPAM_KEYS.includes(list[i].key) && !(list[i].key in top)) top[list[i].key] = list[i].value
  if (!Object.keys(top).length) return null
  let score = null, flagged = null, symbols = []
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null }
  if (top['x-spamd-result']) {
    const v = top['x-spamd-result']
    score = num(/\[\s*(-?\d+(?:\.\d+)?)\s*\/\s*-?\d+(?:\.\d+)?\s*\]/.exec(v)?.[1])
    const f = /^\s*[a-z0-9_-]+\s*:\s*(true|false)\b/i.exec(v)
    if (f) flagged = f[1].toLowerCase() === 'true'
    symbols = v.split(';').slice(1).map(p => /^\s*([A-Za-z0-9_]+)\s*(\(|\[|$)/.exec(p)?.[1]).filter(Boolean)
  }
  if (top['x-spam-status']) {
    const v = top['x-spam-status']
    if (flagged === null) flagged = /^\s*yes\b/i.test(v)
    if (score === null) score = num(/\bscore=(-?\d+(?:\.\d+)?)/i.exec(v)?.[1])
    if (!symbols.length) symbols = (/\btests=([^\s]+)/i.exec(v)?.[1] || '').split(',').map(t => t.trim()).filter(t => /^[A-Za-z0-9_]+$/.test(t))
  }
  if (top['x-rspamd-score'] !== undefined) score = num(top['x-rspamd-score']) ?? score
  if (top['x-spam'] !== undefined && flagged === null) flagged = /^\s*(yes|true)\b/i.test(top['x-spam'])
  const action = top['x-rspamd-action'] ? clip(decodeHeaderText(top['x-rspamd-action']), 100) : flagged ? 'spam' : null
  return { score, action, symbols: [...new Set(symbols)].slice(0, 100).map(x => x.slice(0, 100)) }
}

function warningsOf(list, { from, ourAuth, authservId, boundary }) {
  const out = []
  const fromDomain = domainOf(from?.address)
  const fromOrg = orgDomain(fromDomain)
  const replyTo = parseAddressList(firstValue(list, 'reply-to'))[0]
  const returnPath = domainOf(firstValue(list, 'return-path'))
  if (fromOrg && replyTo?.address) {
    const d = domainOf(replyTo.address)
    if (d && orgDomain(d) !== fromOrg) out.push(`reply-to differs from from: reply-to domain ${d}, from domain ${fromDomain}`)
  }
  if (fromOrg && returnPath && orgDomain(returnPath) !== fromOrg) {
    out.push(`return-path differs from from: return-path domain ${returnPath}, from domain ${fromDomain}`)
  }
  const named = addressesIn(from?.name)
  const actual = String(from?.address || '').toLowerCase()
  const other = named.find(a => a !== actual)
  if (other) out.push(`display name holds another address: ${other}, actual address ${from.address}`)
  else if (named.length) out.push(`display name holds an address: ${named[0]}`)
  if (boundary < 0) out.push('no Received header: this mail did not come in through our server, so no auth or spam result is trusted')
  else if (!authservId) out.push('no authserv-id is set for this site, so no auth result is trusted')
  else if (!ourAuth) out.push('no auth results from our server')
  return out.slice(0, 20).map(w => w.slice(0, 500))
}

// The envelope's auth: authDigest in shared/ai-tools.js.
export function authDigestOf(raw, { authservId = '' } = {}) {
  return digestParts(listOf(raw), authservId).auth
}

function digestParts(list, authservId) {
  const id = String(authservId || '').toLowerCase()
  const { boundary, hop } = receivedBoundary(list, id)
  let ourAuth = null
  if (id) {
    for (let i = 0; i < boundary; i++) {
      if (list[i].key !== 'authentication-results') continue
      const ar = parseAuthResults(list[i].value)
      if (ar.id === id) { ourAuth = ar; break }
    }
  }
  const from = parseAddressList(firstValue(list, 'from'))[0] || null
  const fromOrg = orgDomain(domainOf(from?.address))
  const pick = method => ourAuth?.results.find(r => r.method === method) || null
  const spfR = pick('spf')
  const dmarcR = pick('dmarc')
  const dkimR = chooseDkim(ourAuth?.results.filter(r => r.method === 'dkim') || [], fromOrg)
  const spf = authValue(spfR?.result)
  const dkim = authValue(dkimR?.result)
  const dmarc = authValue(dmarcR?.result)
  const dkimDomain = dkimR ? clip(dkimDomainOf(dkimR), 253) : null
  let aligned = null
  if (dmarc === 'pass') aligned = true
  else if (dmarc === 'fail') aligned = false
  else if (ourAuth && fromOrg && (spf !== 'none' || dkim !== 'none')) {
    const spfDomain = domainOf(spfR?.props['smtp.mailfrom']) || (spfR?.props['smtp.helo'] || '').toLowerCase()
    aligned = (dkim === 'pass' && orgDomain(dkimDomain) === fromOrg) || (spf === 'pass' && orgDomain(spfDomain) === fromOrg)
  }
  const auth = {
    spf, dkim, dkimDomain, dmarc, aligned,
    spam: boundary > 0 ? spamOf(list, boundary) : null,
    warnings: warningsOf(list, { from, ourAuth, authservId: id, boundary })
  }
  return { auth, hop, from }
}

const textOf = (list, key, n = 1000) => {
  const v = firstValue(list, key)
  return v == null ? null : clip(decodeHeaderText(v), n)
}
const bareAddress = (list, key) => {
  const v = firstValue(list, key)
  if (v == null) return null
  const a = parseAddressList(v)[0]?.address || decodeHeaderText(v).replace(/^<|>$/g, '')
  return clip(a, 1000)
}

// read_headers' digest.
export function headerDigest(raw, { authservId = '' } = {}) {
  const list = listOf(raw)
  const { auth, hop } = digestParts(list, authservId)
  return {
    from: textOf(list, 'from'),
    sender: textOf(list, 'sender'),
    replyTo: textOf(list, 'reply-to'),
    returnPath: bareAddress(list, 'return-path'),
    deliveredTo: bareAddress(list, 'delivered-to'),
    originalTo: bareAddress(list, 'x-original-to'),
    listId: textOf(list, 'list-id'),
    listUnsubscribe: list.some(h => h.key === 'list-unsubscribe'),
    precedence: textOf(list, 'precedence', 100),
    autoSubmitted: textOf(list, 'auto-submitted', 100),
    messageId: textOf(list, 'message-id', 2000),
    date: textOf(list, 'date', 200),
    firstExternalHop: hop ? { from: clip(decodeHeaderText(hop.from), 1000), ip: clip(hop.ip, 64), date: clip(hop.date, 200) } : null,
    auth
  }
}

// Every raw header for read_headers all: true, each value cut at 2,000
// characters, at most 500.
export function allRawHeaders(raw) {
  const list = listOf(raw)
  return {
    headers: list.slice(0, HEADERS_MAX).map(h => ({ name: h.name.slice(0, 200), value: decodeHeaderText(h.value).slice(0, HEADER_VALUE_MAX) })),
    truncated: list.length > HEADERS_MAX
  }
}
