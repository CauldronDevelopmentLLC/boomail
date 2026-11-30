// Memory files as Markdown with "## Section" headings, and the edits
// memory_write makes to them: append, replace_section, remove_section.

import { BoomailError } from '#shared/errors.js'
import { checkMemoryText } from '#shared/ai-store.js'
import { findMemorySecret } from './secrets.js'

const H2 = /^##[ \t](.*)$/ // the title is trimmed with a loop: no regex backtracking
const TOP = /^#{1,2}[ \t]/ // a heading that ends a section

const bad = (field, message) => new BoomailError('BAD_REQUEST', message, { field })

// The memory key the store expects: none for user, lowercase otherwise.
export function memoryKeyFor(scope, key) {
  if (scope === 'user') return undefined
  const k = typeof key === 'string' ? key.trim().toLowerCase() : ''
  if (!k) throw bad('key', `Scope ${scope} needs a key: the lowercase ${scope === 'address' ? 'email address' : 'domain'}.`)
  return k
}

export function sectionName(section) {
  const name = String(section ?? '').replace(/^[\s#]+/, '').replace(/[ \t]+/g, ' ').trim()
  if (!name) throw bad('section', 'Give a section title, for example "Writing style".')
  if (/[\r\n]/.test(name)) throw bad('section', 'A section title is one line.')
  return name
}

// [{ name, start, end }]: start is the heading line, end the line after the body.
export function memorySections(lines) {
  const out = []
  lines.forEach((line, i) => {
    if (TOP.test(line) && out.length && out[out.length - 1].end === null) out[out.length - 1].end = i
    const m = H2.exec(line)
    const name = m ? headingTitle(m[1]) : ''
    if (name) out.push({ name, start: i, end: null })
  })
  if (out.length && out[out.length - 1].end === null) out[out.length - 1].end = lines.length
  return out
}

// "  Title ##  " -> "Title": blanks and closing #s off both ends.
function headingTitle(text) {
  let a = 0, b = text.length
  while (a < b && (text[a] === ' ' || text[a] === '\t')) a++
  while (b > a && (text[b - 1] === ' ' || text[b - 1] === '\t' || text[b - 1] === '#')) b--
  return text.slice(a, b)
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase()

function tidy(lines) {
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return text ? text + '\n' : ''
}

function bodyLines(text) {
  const t = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (t.split('\n').some(l => TOP.test(l))) {
    throw bad('text', 'The text must not hold # or ## headings. Write one section per call; ### is fine.')
  }
  return t ? t.split('\n') : []
}

// The file after one edit. Throws NOT_FOUND when remove_section finds nothing.
export function applyMemoryOp(doc, { op, section, text }) {
  const name = sectionName(section)
  const lines = String(doc ?? '').replace(/\r\n?/g, '\n').split('\n')
  const hit = memorySections(lines).find(s => same(s.name, name))
  if (op === 'remove_section') {
    if (!hit) throw new BoomailError('NOT_FOUND', `There is no section "${name}".`, { field: 'section' })
    lines.splice(hit.start, hit.end - hit.start)
    return tidy(lines)
  }
  const add = bodyLines(text)
  if (!add.length) throw bad('text', `Give the text to ${op === 'append' ? 'append' : 'put in the section'}.`)
  if (!hit) return tidy([...lines, '', `## ${name}`, ...add])
  if (op === 'append') {
    let at = hit.end
    while (at > hit.start + 1 && !lines[at - 1].trim()) at--
    lines.splice(at, 0, ...add, '')
    return tidy(lines)
  }
  if (op === 'replace_section') {
    lines.splice(hit.start + 1, hit.end - hit.start - 1, ...add, '')
    return tidy(lines)
  }
  throw bad('op', 'Unknown memory operation.')
}

// Refuses text that looks like a secret, with a clear tool error.
export function refuseMemorySecrets(...texts) {
  for (const t of texts) {
    const kind = findMemorySecret(t)
    if (kind) {
      throw new BoomailError('BAD_REQUEST', `Refused: the text looks like ${kind}. Memory never keeps passwords, ` +
        'one-time codes, card, IBAN or account numbers, or keys. Leave it out, or tell the user to keep it elsewhere.', { field: 'text' })
    }
  }
}

// checkMemoryText() with a message the model can act on.
export function checkMemorySize(scope, text) {
  try {
    return checkMemoryText(scope, text)
  } catch (e) {
    if (e?.code !== 'TOO_LARGE') throw e
    throw new BoomailError('TOO_LARGE', `${e.message} This change would pass it. Shorten or remove a section first ` +
      '(memory_read, then replace_section or remove_section).', { field: 'text' })
  }
}

export const memoryToolResult = (scope, d) => ({ scope, key: scope === 'user' ? null : (d.key ?? null), text: d.text, size: d.size, max: d.max })
