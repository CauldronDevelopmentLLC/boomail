// The key that encrypts the users' AI provider keys (plan #ai-storage),
// derived with HKDF-SHA256 from the server secret file (config aiSecretFile,
// default /etc/boomail/secret: at least 32 random bytes, boomail 0600). A
// password change does not touch it, so a saved key stays readable.
//
// With the fake backend (dev, e2e) and no secret file, a secret is made in
// <dataDir>/secret. The real backend refuses to run AI without the file.
// Neither the secret nor the derived key is ever logged.

import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hkdfSync, randomBytes } from 'node:crypto'
import { BoomailError } from '#shared/errors.js'
import { getConfig } from './config.js'

export const SECRET_MIN_BYTES = 32
const SALT = 'boomail ai key'
const INFO = 'key.enc v1'

const cache = new Map() // secret path (and dev data dir) -> derived key
const warned = new Set()

const notSetUp = () => new BoomailError('INTERNAL', 'AI is not set up on this server.')

function warnOnce(key, message) {
  if (warned.has(key)) return
  warned.add(key)
  console.error(`boomail: ${message}`)
}

function readSecret(path) {
  const data = readFileSync(path)
  try {
    if (statSync(path).mode & 0o077) warnOnce(`mode:${path}`, `${path} can be read by others; make it 0600`)
  } catch { /* stat after a read cannot really fail */ }
  return data
}

// A secret for dev and tests, made once in dataDir.
function devSecret(dataDir) {
  const path = join(dataDir, 'secret')
  try {
    return { path, data: readFileSync(path) }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(path, randomBytes(SECRET_MIN_BYTES), { mode: 0o600, flag: 'wx' })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  return { path, data: readFileSync(path) }
}

export function deriveKey(secret) {
  return Buffer.from(hkdfSync('sha256', secret, SALT, INFO, 32))
}

// The 32-byte AES key. Throws INTERNAL when the secret is missing or short.
export function aiSecretKey(config = getConfig()) {
  const path = resolve(config.aiSecretFile || '/etc/boomail/secret')
  const id = `${path}\n${config.backend === 'fake' ? config.dataDir || '' : ''}`
  if (cache.has(id)) return cache.get(id)
  let src = { path, data: null }
  try {
    src.data = readSecret(path)
  } catch (err) {
    if (err.code === 'ENOENT' && config.backend === 'fake' && config.dataDir) {
      src = devSecret(resolve(config.dataDir))
    } else {
      warnOnce(`read:${path}`, `cannot read the AI secret ${path} (${err.code || 'error'}); AI keys cannot be saved or read`)
      throw notSetUp()
    }
  }
  if (src.data.length < SECRET_MIN_BYTES) {
    warnOnce(`short:${src.path}`, `the AI secret ${src.path} is shorter than ${SECRET_MIN_BYTES} bytes; AI keys cannot be saved or read`)
    throw notSetUp()
  }
  const key = deriveKey(src.data)
  src.data.fill(0)
  cache.set(id, key)
  return key
}

// Tests: forget derived keys.
export function resetAiSecret() {
  cache.clear()
  warned.clear()
}
