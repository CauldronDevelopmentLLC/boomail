// Turns filter rules into the Sieve script "boomail" (plan #spec-sieve).
// Pure: no I/O, no Nuxt. Runs on the server and in tests.
//
// The rules JSON is the source. It sits at the top of the script in
// "# boomail-rules: <base64>" comment lines, as { v: 1, rules }, each rule
// packed as [field, value, folder] or [field, value, folder, header]. boomail
// reads that comment back and never parses Sieve. A script without the
// comment was edited elsewhere and opens read-only.
//
//   const { script, ruleLines } = generate(rules)
//   readRules(script)          -> rules array, or null without the comment
//   ruleAtLine(ruleLines, 12)  -> index of the rule on line 12, or -1
//   checkRules(rules)          -> [{ index, field, message }] for rules Sieve cannot hold

export const SCRIPT_NAME = 'boomail'
export const HEADER = '# boomail-rules: '
export const FORMAT = 1
export const MAX_SCRIPT = 1048576 // Dovecot's default sieve_max_script_size
const CHUNK = 76
const EOL = '\r\n'

// Sieve header names for each field. "header" uses the rule's own header.
export const HEADERS = Object.freeze({
  from: ['from'],
  to: ['to'],
  cc: ['cc'],
  tocc: ['to', 'cc'],
  subject: ['subject']
})

const FIELD_TEXT = Object.freeze({
  from: 'From', to: 'To', cc: 'Cc', tocc: 'To or Cc', subject: 'Subject', body: 'Body'
})

// Sieve quoted strings cannot hold a bare CR or LF, and the comment lines
// must stay one line each.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/

// Rules the schema allows but Sieve cannot hold. field is the request
// field ("rules[3].value") so the editor can show the error at the rule.
export function checkRules(rules) {
  const out = []
  rules.forEach((r, i) => {
    if (r.field === 'header' && !r.header) out.push({ index: i, field: `rules[${i}].header`, message: 'Enter a header name.' })
    if (CONTROL.test(r.value)) out.push({ index: i, field: `rules[${i}].value`, message: 'The text cannot hold line breaks or control characters.' })
    if (CONTROL.test(r.folder)) out.push({ index: i, field: `rules[${i}].folder`, message: 'The folder name cannot hold control characters.' })
  })
  return out
}

// A Sieve quoted string (RFC 5228 2.4.2): escape backslash and quote.
export const quote = text => '"' + String(text).replace(/[\\"]/g, c => '\\' + c) + '"'

const list = items => items.length === 1 ? quote(items[0]) : '[' + items.map(quote).join(', ') + ']'

// Only the fields boomail uses, in a fixed order, so the same rules always
// give the same script.
export const cleanRule = r => r.field === 'header'
  ? { field: r.field, header: r.header, value: r.value, folder: r.folder }
  : { field: r.field, value: r.value, folder: r.folder }

// Arrays, not objects: the header holds every rule, so key names would add
// about a third to the script.
const pack = r => r.field === 'header' ? [r.field, r.value, r.folder, r.header] : [r.field, r.value, r.folder]
const unpack = a => {
  if (!Array.isArray(a)) throw new Error('Bad rule')
  const [field, value, folder, header] = a
  return a.length === 4 ? { field, header, value, folder } : { field, value, folder }
}

function comment(r, n) {
  const what = r.field === 'header' ? r.header : FIELD_TEXT[r.field]
  // CONTROL is already refused by checkRules; this keeps the comment one line anyway.
  return `# ${n}  ${what} contains ${JSON.stringify(r.value)}  ->  ${r.folder}`.replace(/[\x00-\x1f\x7f]/g, ' ') // eslint-disable-line no-control-regex
}

function condition(r) {
  if (r.field === 'body') return `body :text :contains ${quote(r.value)}`
  const names = r.field === 'header' ? [r.header] : HEADERS[r.field]
  if (!names) throw new Error(`Unknown field ${r.field}`)
  return `header :contains ${list(names)} ${quote(r.value)}`
}

// UTF-8 safe base64 that works in Node and the browser.
export function toBase64(text) {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

export function fromBase64(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

// Returns { script, ruleLines }. ruleLines[i] is the 1-based line of the
// comment above rule i; the rule's if command is on the next line.
export function generate(rules) {
  const clean = rules.map(cleanRule)
  const b64 = toBase64(JSON.stringify({ v: FORMAT, rules: clean.map(pack) }))
  const lines = []
  for (let i = 0; i < b64.length; i += CHUNK) lines.push(HEADER + b64.slice(i, i + CHUNK))
  lines.push('# Written by boomail. Edit your filters in boomail, or this script opens read-only there.')
  const ruleLines = []
  if (clean.length) {
    // No :create (so no "mailbox"): a rule whose folder was deleted must not
    // recreate it. Sieve keeps that mail in INBOX, as SquirrelMail did.
    const ext = ['fileinto']
    if (clean.some(r => r.field === 'body')) ext.push('body')
    lines.push(`require ${list(ext)};`)
    clean.forEach((r, i) => {
      ruleLines.push(lines.length + 1)
      lines.push(comment(r, i + 1))
      lines.push(`if ${condition(r)} { fileinto ${quote(r.folder)}; stop; }`)
    })
  }
  return { script: lines.join(EOL) + EOL, ruleLines }
}

export const generateScript = rules => generate(rules).script

// The rule that holds a script line, or -1 for the header and require lines.
export function ruleAtLine(ruleLines, line) {
  if (!line || !ruleLines.length || line < ruleLines[0]) return -1
  let lo = 0, hi = ruleLines.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ruleLines[mid] <= line) lo = mid
    else hi = mid - 1
  }
  return line <= ruleLines[lo] + 1 ? lo : -1
}

// The rules from the boomail-rules comment, or null when the script has no
// such comment (edited elsewhere) or the comment cannot be read.
// Reads only the leading comment lines; the rest of the script is ignored.
export function readRules(script) {
  if (typeof script !== 'string') return null
  let b64 = ''
  for (const line of script.split(/\r?\n/)) {
    if (!line.startsWith(HEADER)) break
    b64 += line.slice(HEADER.length).trim()
  }
  if (!b64) return null
  try {
    const doc = JSON.parse(fromBase64(b64))
    if (!doc || doc.v !== FORMAT || !Array.isArray(doc.rules)) return null
    return doc.rules.map(unpack)
  } catch {
    return null
  }
}
