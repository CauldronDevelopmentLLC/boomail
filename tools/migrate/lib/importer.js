// Import SquirrelMail users into boomail:
//   <out>/<lowercase-address>/prefs.json    the prefs document (shared/prefs)
//   <out>/<lowercase-address>/filters.json  { rules } (shared/api/filters.js)
//   <out>/<lowercase-address>/import.log    what was imported, skipped and dropped
//   <sieve-dir>/<domain>/sieve/<user>/boomail.sieve and the active link
//     <sieve-dir>/<domain>/sieve/<user>.sieve (see write.js)
// A dry run reads everything, plans every step and writes nothing.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeLogin, userDir } from '../../../shared/prefs/index.js'
import { isEmail } from '../../../shared/schema.js'
import { countNonDefault, readPrefsFile, readText, userFiles } from './files.js'
import { mapPrefs } from './map.js'
import { convertFilters } from './filters.js'
import { looksSerialized, toList, unserialize } from './php.js'
import { applyPlan, describeStep, planUser, stamp } from './write.js'

// The users to import come from the caller (--users or --users-file).
// There is no default list. Returns the lowercase addresses, deduplicated.
export function checkUsers(users) {
  if (!Array.isArray(users) || !users.length) {
    throw new Error('Give the users to import with --users or --users-file. There is no default list.')
  }
  const out = []
  for (const u of users) {
    const a = normalizeLogin(u)
    if (!isEmail(a)) throw new Error(`Not an email address: ${JSON.stringify(String(u))}.`)
    if (!out.includes(a)) out.push(a)
  }
  return out
}

const NOT_IMPORTED_KINDS = {
  abook: 'address book: not imported',
  spam: 'spam settings: not imported',
  spamrc: 'spam settings: not imported',
  words: 'spell check words: not imported',
  gnupg: 'gpg keys: not imported',
  mailfetch: 'mail fetch: not imported',
  newmail: 'new mail settings: not imported',
  bayesspam: 'bayes spam data: not imported',
  other: 'unknown file: not imported'
}

// Pick one profile among the case variants of a user's .pref files: the one
// with the most non-default settings. Ties go to the all-lowercase spelling,
// then to the first name in sort order. Never by date.
export function choosePrefFile(dataDir, prefFiles, defaults) {
  const scored = prefFiles.map(f => {
    const prefs = readPrefsFile(join(dataDir, f.name))
    return { ...f, prefs, score: countNonDefault(prefs, defaults) }
  })
  scored.sort((a, b) =>
    b.score - a.score ||
    (a.spelling === a.spelling.toLowerCase() ? 0 : 1) - (b.spelling === b.spelling.toLowerCase() ? 0 : 1) ||
    (a.name < b.name ? -1 : 1))
  return scored
}

// Import one user. Returns a result object; writes nothing.
export function importUser(dataDir, address, { defaults = new Map(), names, folders } = {}) {
  const login = normalizeLogin(address)
  userDir(login) // throws on an unsafe address
  const log = []
  const files = userFiles(dataDir, login, names)
  const result = {
    address: login, found: false, chosen: null, doc: null, rules: [], log,
    counts: { addresses: 0, signatures: 0, rules: 0, skippedFiles: 0, skippedRules: 0, warnings: 0, droppedKeys: 0 }
  }
  const skip = (name, why) => { log.push(`skipped file ${name}: ${why}`); result.counts.skippedFiles++ }
  const warn = msg => { log.push(`warning: ${msg}`); result.counts.warnings++ }

  // Files whose name only starts with this address (for example
  // "<address>@other.com.gnupg") belong to another user.
  const own = files.filter(f => f.kind !== 'other' || !f.suffix.startsWith('@'))
  for (const f of files) if (!own.includes(f)) skip(f.name, 'not this user\'s file')

  const prefFiles = own.filter(f => f.kind === 'pref' && !f.isDir)
  if (!prefFiles.length) {
    warn('no .pref file; nothing imported.')
    for (const f of own) skip(f.name, 'no profile')
    return result
  }
  const ranked = choosePrefFile(dataDir, prefFiles, defaults)
  const chosen = ranked[0]
  result.found = true
  result.chosen = chosen.name
  log.push(`profile: ${chosen.name} (${chosen.score} non-default settings)`)
  for (const f of ranked.slice(1)) skip(f.name, `other spelling with ${f.score} non-default settings; not merged`)

  // Signatures of the chosen spelling only.
  const signatures = new Map()
  for (const f of own) {
    if (f.kind === 'pref') continue
    if (f.kind === 'sig' && f.spelling === chosen.spelling && !f.isDir) {
      signatures.set(f.sigIndex, readText(join(dataDir, f.name)))
      log.push(`signature: ${f.name}`)
    } else if (f.kind === 'sig') {
      skip(f.name, 'signature of another spelling')
    } else {
      skip(f.name, NOT_IMPORTED_KINDS[f.kind] ?? NOT_IMPORTED_KINDS.other)
    }
  }

  const mapped = mapPrefs(chosen.prefs, { login, signatures })
  result.doc = mapped.doc
  result.counts.addresses = mapped.counts.addresses
  result.counts.signatures = mapped.counts.signatures
  for (const w of mapped.warnings) warn(w)
  for (const d of mapped.dropped) {
    let extra = ''
    const v = chosen.prefs.get(d.key)
    if (looksSerialized(v)) {
      try { extra = ` (${toList(unserialize(v)).length} entries)` } catch { extra = ' (unreadable PHP data)' }
    }
    log.push(`not imported: ${d.key}${extra}: ${d.reason}`)
    result.counts.droppedKeys++
  }

  const f = convertFilters(chosen.prefs, { folders: folders?.get(login) })
  result.rules = f.rules
  result.counts.rules = f.rules.length
  result.counts.skippedRules = f.skipped.length
  for (const w of f.warnings) warn(w)
  for (const sk of f.skipped) log.push(`skipped rule ${sk}`)
  log.push(`imported: ${result.counts.addresses} addresses, ${result.counts.signatures} signatures, ${f.rules.length} filter rules`)
  return result
}

// Import the given users. Returns { results }; each result gets
// plan ({ steps, notes, failed }) and failed (a reason, or null).
//   dataDir     SquirrelMail data dir (read only)
//   users       addresses to import (required; no default)
//   out         boomail users dir: <out>/<address>/prefs.json ...
//   sieveDir    vmail root: <sieveDir>/<domain>/sieve/<user>/boomail.sieve
//   dryRun      plan and report, write nothing
//   force       back up and replace existing prefs and scripts
//   owner, sieveOwner   { uid, gid, spec } from resolveOwner()
//   generate    rules -> Sieve text (needed with sieveDir)
//   compile     optional text -> { ok, output } (sievec)
//   folders     optional Map address -> Set of IMAP folder names
//   apply       options for applyPlan (tests)
export function runImport({
  dataDir, out, sieveDir, dryRun = false, force = false, users, folders,
  owner, sieveOwner, generate, compile, apply = {}, now = stamp()
} = {}) {
  users = checkUsers(users)
  if (!dataDir || !existsSync(dataDir)) throw new Error('The data dir does not exist.')
  if (!dryRun && !out && !sieveDir) throw new Error('Give --out, --sieve-dir or --dry-run.')
  if (out && !dryRun && !existsSync(out)) throw new Error(`The prefs dir ${out} does not exist.`)
  if (sieveDir && !dryRun && !existsSync(sieveDir)) throw new Error(`The Sieve dir ${sieveDir} does not exist.`)
  const names = readdirSync(dataDir)
  const defaultsPath = join(dataDir, 'default_pref')
  const defaults = existsSync(defaultsPath) ? readPrefsFile(defaultsPath) : new Map()
  const results = users.map(u => importUser(dataDir, u, { defaults, names, folders }))
  if (!existsSync(defaultsPath)) for (const r of results) r.log.unshift('warning: no default_pref; every set key counts as non-default.')

  for (const r of results) {
    const logText = `boomail import ${new Date().toISOString()}\n${r.log.join('\n')}\n`
    try {
      r.plan = planUser(r, { out, sieveDir, force, owner, sieveOwner, generate, compile, now, logText })
    } catch (e) {
      r.plan = { steps: [], notes: [], failed: e.message }
    }
    r.failed = r.plan.failed
    r.applied = false
    if (dryRun || r.failed) continue
    try {
      applyPlan(r.plan.steps, apply)
      r.applied = true
    } catch (e) {
      r.failed = `write failed: ${e.message}`
    }
  }
  return { results }
}

// One block per user and a total. Prefs and Sieve paths hold addresses; no
// other personal data (no names, folders or rule text).
export function summary({ results }, { dryRun = false, verbose = false } = {}) {
  const lines = [dryRun ? 'Dry run. Nothing written.' : 'Import done.']
  const t = { users: 0, failed: 0, addresses: 0, signatures: 0, rules: 0, skippedRules: 0, warnings: 0 }
  for (const r of results) {
    if (r.found && !r.failed) t.users++
    if (r.failed) t.failed++
    for (const k of ['addresses', 'signatures', 'rules', 'skippedRules', 'warnings']) t[k] += r.counts[k]
    const status = r.failed ? `FAILED: ${r.failed}` : dryRun ? 'ok (dry run)' : 'ok'
    lines.push(`${r.address}: ${status}`)
    lines.push(`  identities: ${r.counts.addresses} addresses, ${r.counts.signatures} with a signature, ` +
      `rules: ${r.counts.rules} (${r.counts.skippedRules} skipped), warnings: ${r.counts.warnings}, skipped files: ${r.counts.skippedFiles}`)
    const plan = r.plan ?? { steps: [], notes: [] }
    for (const s of plan.steps) lines.push(`  ${dryRun ? 'would ' : ''}${describeStep(s)}`)
    for (const n of plan.notes) lines.push(`  ${n}`)
    if (verbose) for (const l of r.log) if (l.startsWith('warning')) lines.push(`  ${l}`)
  }
  lines.push(`total: ${t.users}/${results.length} users ok, ${t.failed} failed, ${t.addresses} addresses, ${t.signatures} signatures, ` +
    `${t.rules} filter rules (${t.skippedRules} skipped), ${t.warnings} warnings`)
  return lines.join('\n')
}
