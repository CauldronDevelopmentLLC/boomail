// The prefs store: one JSON file per lowercase address,
// <dir>/users/<address>/prefs.json (owner boomail, mode 0600).
// Reads fill in defaults. A section that does not match its schema falls
// back to its defaults, so one bad section never locks a user out.
// Writes go to a temp file in the same directory, then rename(), so a crash
// never leaves half a file. Writes for one user run one at a time.

import { mkdirSync, readFileSync, renameSync, writeFileSync, openSync, fsyncSync, closeSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import * as s from '#shared/schema.js'
import { BoomailError } from '#shared/errors.js'
import { SECTIONS, VERSION, defaultPrefs, prefs as prefsSchema, prefsPath, normalizeLogin } from '#shared/prefs/index.js'
import { migrate as migrateIdentities } from '#shared/prefs/identities.js'

export function createPrefsStore({ dir, log = console.warn } = {}) {
  if (!dir) throw new Error('createPrefsStore needs a dir.')
  const queues = new Map()

  const file = user => join(dir, prefsPath(normalizeLogin(user)))

  // The whole document for user. A user without From addresses (a new
  // user) is offered the login address; it is stored on the next save.
  function read(user) {
    return offerLogin(readFile(user), user)
  }

  function readFile(user) {
    let raw
    try {
      raw = readFileSync(file(user), 'utf8')
    } catch (err) {
      if (err.code === 'ENOENT') return defaultPrefs()
      throw new BoomailError('INTERNAL', 'Cannot read your settings.', { cause: err })
    }
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      log(`boomail: ${file(user)} is not JSON; using defaults`)
      return defaultPrefs()
    }
    return repair(data, msg => log(`boomail: ${file(user)}: ${msg}`))
  }

  function writeNow(user, doc) {
    const path = file(user)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o600 })
      const fd = openSync(tmp, 'r')
      try { fsyncSync(fd) } finally { closeSync(fd) }
      renameSync(tmp, path)
    } catch (err) {
      rmSync(tmp, { force: true })
      throw new BoomailError('INTERNAL', 'Cannot save your settings.', { cause: err })
    }
  }

  // Runs fn(currentDoc) -> newDoc for one user, one at a time.
  function update(user, fn) {
    const key = normalizeLogin(user)
    const prev = queues.get(key) || Promise.resolve()
    const next = prev.catch(() => {}).then(() => {
      const doc = fn(read(key))
      writeNow(key, doc)
      return doc
    })
    queues.set(key, next)
    next.finally(() => { if (queues.get(key) === next) queues.delete(key) }).catch(() => {})
    return next
  }

  return {
    file,
    // The whole document, defaults filled in.
    read,
    // Replace the whole document. Missing sections and keys get defaults.
    async write(user, doc) {
      const v = checked(prefsSchema, doc, '')
      return structuredClone(await update(user, () => v))
    },
    getSection(user, section) {
      known(section)
      return structuredClone(read(user)[section])
    },
    // Changes only this section. Other sections stay as they are on disk.
    async setSection(user, section, value) {
      known(section)
      const v = checked(SECTIONS[section].schema, value, '')
      const doc = await update(user, d => ({ ...d, [section]: v }))
      return structuredClone(doc[section])
    }
  }
}

function known(section) {
  if (!Object.hasOwn(SECTIONS, section)) throw new Error(`Unknown prefs section ${section}`)
}

function checked(schema, value, prefix) {
  const r = s.check(schema, value)
  if (!r.ok) {
    const first = r.errors[0]
    const field = [prefix, first.path].filter(Boolean).join('.') || undefined
    throw new BoomailError('BAD_REQUEST', first.message, { field, detail: r.errors })
  }
  return r.value
}

// Older section shapes, turned into the current one before the check. The
// result is written back on the next save of any section.
// The identities section with the login address as the only, default
// address when it has none.
export function offerLogin(doc, user) {
  const ids = doc.identities
  if (ids.addresses.length) return doc
  return { ...doc, identities: { ...ids, addresses: [{ email: normalizeLogin(user), name: '', signature: '', replyTo: '', default: true }] } }
}

// Removed options: signature.prefixSig (users put "-- " in the signature
// text), compose.deleteMoveNext (Delete and Move always open the next
// message) and display.fullDate, showHtmlDefault and showInlineImages
// (always on).
const without = (...keys) => v => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
  const out = { ...v }
  for (const k of keys) delete out[k]
  return out
}

export const MIGRATIONS = Object.freeze({
  signature: without('prefixSig'),
  compose: without('deleteMoveNext'),
  display: without('fullDate', 'showHtmlDefault', 'showInlineImages'),
  // identities: an array of identities, or { name, signature, addresses }
  // with one name and signature for all -> { addresses } with a name and
  // signature on each address (shared/prefs/identities.js).
  identities: migrateIdentities,
  // layout { paneWidths: [folders, list] } (three panes) -> { foldersWidth }.
  // Unknown keys are dropped; the width is clamped to 120..800.
  layout(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
    let w = v.foldersWidth
    if (w === undefined && Array.isArray(v.paneWidths)) w = v.paneWidths[0]
    if (typeof w !== 'number' || !Number.isFinite(w)) return {}
    return { foldersWidth: Math.min(800, Math.max(120, Math.round(w))) }
  }
})

// A document from disk: keep each valid section, use defaults for the rest.
export function repair(data, warn = () => {}) {
  const out = defaultPrefs()
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    warn('not an object; using defaults')
    return out
  }
  for (const [name, mod] of Object.entries(SECTIONS)) {
    if (data[name] === undefined) continue
    const value = MIGRATIONS[name] ? MIGRATIONS[name](data[name]) : data[name]
    const r = s.check(mod.schema, value)
    if (r.ok) out[name] = r.value
    else warn(`section ${name} is not valid (${r.errors[0].path} ${r.errors[0].message}); using defaults`)
  }
  for (const k of Object.keys(data)) {
    if (k !== 'version' && !Object.hasOwn(SECTIONS, k)) warn(`unknown section ${k} dropped`)
  }
  out.version = VERSION
  return out
}
