// Reading the SquirrelMail data dir: .pref files, signatures, and which files
// belong to which user. Flat data dir only (dir_hash_level 0).

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { decodeText } from './php.js'

// Parse a .pref file like SquirrelMail's file_prefs.php: one key=value per
// line, split at the first "=". Lines without a key are ignored.
export function parsePrefs(text) {
  const out = new Map()
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    const at = line.indexOf('=')
    if (at <= 0) continue
    out.set(line.slice(0, at), line.slice(at + 1))
  }
  return out
}

export function readText(path) {
  return decodeText(readFileSync(path))
}

export function readPrefsFile(path) {
  return parsePrefs(readText(path))
}

// Keys that are stale data, not settings. They do not count when picking a
// profile among case variants.
const NOT_SETTINGS = /^(my_last_|security_tokens$|my_page_first_shown$)/

// How many settings differ from default_pref. A key missing from
// default_pref counts when its value is not empty.
export function countNonDefault(prefs, defaults) {
  let n = 0
  for (const [k, v] of prefs) {
    if (NOT_SETTINGS.test(k)) continue
    if (defaults.has(k) ? defaults.get(k) !== v : v !== '') n++
  }
  return n
}

// File kinds by suffix after the username. Order matters: longest first.
const KINDS = [
  [/^\.pref$/, 'pref'],
  [/^\.sig$/, 'sig'],
  [/^\.si(\d+)$/, 'sig'],
  [/^\.abook$/, 'abook'],
  [/^\.spam$/, 'spam'],
  [/^-spamrc$/, 'spamrc'],
  [/^\.words$/, 'words'],
  [/^\.gnupg$/, 'gnupg'],
  [/^\.mailfetch.*$/, 'mailfetch'],
  [/^\.newmail.*$/, 'newmail'],
  [/^\.bayes.*$/, 'bayesspam']
]

// Files whose name starts with the address in any case. Returns
// [{ name, spelling, suffix, kind, sigIndex, isDir }].
export function userFiles(dataDir, address, names = readdirSync(dataDir)) {
  const a = address.toLowerCase()
  const out = []
  for (const name of names) {
    if (name.length <= a.length || name.slice(0, a.length).toLowerCase() !== a) continue
    const spelling = name.slice(0, a.length)
    const suffix = name.slice(a.length)
    let kind = 'other', sigIndex = null
    for (const [re, k] of KINDS) {
      const m = re.exec(suffix)
      if (m) {
        kind = k
        if (k === 'sig') sigIndex = m[1] === undefined ? 0 : Number(m[1])
        break
      }
    }
    // "<address>@domain.gnupg" and the like: another user's name that starts
    // with this address. Not this user's file, but list it as skipped.
    let isDir = false
    try { isDir = statSync(join(dataDir, name)).isDirectory() } catch { /* gone */ }
    out.push({ name, spelling, suffix, kind, sigIndex, isDir })
  }
  return out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
}
