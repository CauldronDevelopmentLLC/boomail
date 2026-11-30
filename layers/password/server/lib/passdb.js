// Changes one password in the Dovecot passdb file. boomail has group write
// access to passdb and to its directory, and edits the file itself.
//
//   const db = createPassdb({ file: '/var/www/etc/dovecot/passdb' })
//   await db.change({ address, current, password })
//
// change() throws PassdbError with code:
//   BAD_INPUT       the address or the current password is malformed
//   PASSWORD_WRONG  unknown address or wrong current password (the same answer for both)
//   PASSWORD_WEAK   the new password fails the policy
//   BUSY            passdb stays locked by another change
//   UNAVAILABLE     passdb is missing, or boomail cannot write it or its directory
//   ERROR           anything else (not a regular file, a symlink, two entries for
//                   the address, a hash scheme it cannot check)
//
// How it edits passdb:
//   - Changes in this process run one at a time. Across processes, it takes the
//     lock file <passdb>.lock (exclusive create) and waits up to 5 s. It breaks a
//     lock older than 60 s whose pid is not running, and never removes a lock
//     file it did not create (see lock() below). It writes passdb only while
//     the lock is still its own.
//   - Finds the one line whose user field equals the address (case-insensitive
//     string compare, never a regular expression built from input), and checks
//     the current password against that line's hash (SHA512-CRYPT or MD5-CRYPT)
//     with a constant-time compare.
//   - Writes {SHA512-CRYPT}$6$<salt>$<hash> into the password field and keeps
//     every other byte.
//   - Writes a new file in the same directory with the same mode and group,
//     fsyncs it, and renames it over passdb. Readers see the old file or the
//     new one, never half of one.
//
// Uses only node: built-ins. Passwords never go in errors or logs.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const PASSDB = '/var/www/etc/dovecot/passdb'
export const MAX_INPUT = 16 * 1024
export const LOCK_WAIT_MS = 5000
export const LOCK_STALE_MS = 60 * 1000
const MIN_LENGTH = 8
const MAX_LENGTH = 1024
const ROUNDS = 5000 // the sha512-crypt default, as `openssl passwd -6` and SquirrelMail used

export const PASSDB_CODES = Object.freeze(['BAD_INPUT', 'PASSWORD_WRONG', 'PASSWORD_WEAK', 'BUSY', 'UNAVAILABLE', 'ERROR'])

export class PassdbError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'PassdbError'
    this.code = code
  }
}

const fail = (code, message, cause) => new PassdbError(code, message, { cause })

// ---- crypt(3) hashes ------------------------------------------------------

const B64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

function to64(value, n) {
  let out = ''
  while (n-- > 0) {
    out += B64[value & 0x3f]
    value >>>= 6
  }
  return out
}

function repeatTo(buf, length) {
  const out = Buffer.alloc(length)
  for (let i = 0; i < length; i++) out[i] = buf[i % buf.length]
  return out
}

// SHA-512 crypt ($6$), as specified by Ulrich Drepper.
export function sha512Crypt(password, salt, rounds = ROUNDS) {
  const key = Buffer.from(password, 'utf8')
  const s = Buffer.from(salt, 'latin1')
  const H = (...parts) => {
    const h = crypto.createHash('sha512')
    for (const p of parts) h.update(p)
    return h.digest()
  }

  const b = H(key, s, key)
  const a = crypto.createHash('sha512')
  a.update(key)
  a.update(s)
  let i
  for (i = key.length; i > 64; i -= 64) a.update(b)
  a.update(b.subarray(0, i))
  for (i = key.length; i > 0; i >>= 1) a.update(i & 1 ? b : key)
  let c = a.digest()

  const dp = crypto.createHash('sha512')
  for (i = 0; i < key.length; i++) dp.update(key)
  const p = repeatTo(dp.digest(), key.length)

  const ds = crypto.createHash('sha512')
  for (i = 0; i < 16 + c[0]; i++) ds.update(s)
  const sBytes = repeatTo(ds.digest(), s.length)

  for (let r = 0; r < rounds; r++) {
    const h = crypto.createHash('sha512')
    h.update(r & 1 ? p : c)
    if (r % 3) h.update(sBytes)
    if (r % 7) h.update(p)
    h.update(r & 1 ? c : p)
    c = h.digest()
  }

  const order = [
    [0, 21, 42], [22, 43, 1], [44, 2, 23], [3, 24, 45], [25, 46, 4], [47, 5, 26], [6, 27, 48],
    [28, 49, 7], [50, 8, 29], [9, 30, 51], [31, 52, 10], [53, 11, 32], [12, 33, 54], [34, 55, 13],
    [56, 14, 35], [15, 36, 57], [37, 58, 16], [59, 17, 38], [18, 39, 60], [40, 61, 19], [62, 20, 41]
  ]
  let out = ''
  for (const [x, y, z] of order) out += to64((c[x] << 16) | (c[y] << 8) | c[z], 4)
  out += to64(c[63], 2)
  const prefix = rounds === ROUNDS ? '' : `rounds=${rounds}$`
  return `$6$${prefix}${salt}$${out}`
}

// MD5 crypt ($1$), as in FreeBSD and glibc. Used only to check old hashes.
export function md5Crypt(password, salt) {
  const pw = Buffer.from(password, 'utf8')
  const s = Buffer.from(salt, 'latin1')
  const magic = Buffer.from('$1$')
  let fin = crypto.createHash('md5').update(pw).update(s).update(pw).digest()
  const ctx = crypto.createHash('md5')
  ctx.update(pw)
  ctx.update(magic)
  ctx.update(s)
  for (let pl = pw.length; pl > 0; pl -= 16) ctx.update(fin.subarray(0, Math.min(pl, 16)))
  for (let i = pw.length; i; i >>= 1) ctx.update(i & 1 ? Buffer.from([0]) : pw.subarray(0, 1))
  fin = ctx.digest()
  for (let i = 0; i < 1000; i++) {
    const h = crypto.createHash('md5')
    h.update(i & 1 ? pw : fin)
    if (i % 3) h.update(s)
    if (i % 7) h.update(pw)
    h.update(i & 1 ? fin : pw)
    fin = h.digest()
  }
  let out = ''
  for (const [x, y, z] of [[0, 6, 12], [1, 7, 13], [2, 8, 14], [3, 9, 15], [4, 10, 5]]) {
    out += to64((fin[x] << 16) | (fin[y] << 8) | fin[z], 4)
  }
  out += to64(fin[11], 2)
  return `$1$${salt}$${out}`
}

// Recompute a stored crypt string for a password. Returns null for unknown formats.
function recompute(password, stored) {
  if (stored.startsWith('$6$')) {
    const parts = stored.slice(3).split('$')
    let rounds = ROUNDS
    if (parts.length === 3 && parts[0].startsWith('rounds=')) {
      const n = Number(parts[0].slice(7))
      if (!Number.isInteger(n) || n < 1) return null
      rounds = Math.min(Math.max(n, 1000), 999999999)
      parts.shift()
    }
    if (parts.length !== 2) return null
    const out = sha512Crypt(password, parts[0].slice(0, 16), rounds)
    // A "rounds=" string that equals the default keeps its prefix in the stored hash.
    if (rounds === ROUNDS && stored.startsWith('$6$rounds=')) return out.replace('$6$', `$6$rounds=${ROUNDS}$`)
    return out
  }
  if (stored.startsWith('$1$')) {
    const parts = stored.slice(3).split('$')
    if (parts.length !== 2) return null
    return md5Crypt(password, parts[0].slice(0, 8))
  }
  return null
}

const CRYPT_SCHEMES = ['', '{CRYPT}', '{SHA512-CRYPT}', '{MD5-CRYPT}']

// true when password matches the passdb password field (with its {SCHEME}).
export function checkPassword(password, field) {
  const m = /^(\{[A-Za-z0-9.-]+\})?(.*)$/.exec(field)
  const scheme = (m[1] || '').toUpperCase()
  const stored = m[2]
  if (!CRYPT_SCHEMES.includes(scheme)) throw fail('ERROR', 'The stored hash uses a scheme boomail cannot check.')
  const want = recompute(password, stored)
  if (want === null) throw fail('ERROR', 'The stored hash uses a scheme boomail cannot check.')
  const a = Buffer.from(want, 'latin1')
  const b = Buffer.from(stored, 'latin1')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export function newHash(password) {
  const bytes = crypto.randomBytes(16)
  let salt = ''
  for (const byte of bytes) salt += B64[byte & 0x3f]
  return '{SHA512-CRYPT}' + sha512Crypt(password, salt, ROUNDS)
}

// ---- input ----------------------------------------------------------------

const ADDRESS = /^[A-Za-z0-9._+-]{1,64}(@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})+)?$/

function hasControl(text, allowNewlines) {
  for (const ch of text) {
    const c = ch.codePointAt(0)
    if (c === 0) return true
    if (!allowNewlines && (c < 0x20 || c === 0x7f)) return true
  }
  return false
}

export function checkInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('BAD_INPUT', 'The input is not an object.')
  const keys = Object.keys(input).sort().join(',')
  if (keys !== 'address,current,password') throw fail('BAD_INPUT', 'The input needs exactly address, current and password.')
  const { address, current, password } = input
  if (typeof address !== 'string' || typeof current !== 'string' || typeof password !== 'string') {
    throw fail('BAD_INPUT', 'address, current and password must be strings.')
  }
  const size = Buffer.byteLength(address) + Buffer.byteLength(current) + Buffer.byteLength(password)
  if (size > MAX_INPUT) throw fail('BAD_INPUT', 'The input is too long.')
  // A lone surrogate would turn into U+FFFD in UTF-8 and change the password.
  if (![address, current, password].every(v => v.isWellFormed())) throw fail('BAD_INPUT', 'The input is not valid text.')
  if (address.length > 254 || !ADDRESS.test(address)) throw fail('BAD_INPUT', 'The address is not valid.')
  if (current.length < 1 || current.length > MAX_LENGTH || hasControl(current, true)) {
    throw fail('BAD_INPUT', 'The current password is not valid.')
  }
  if (password.length < MIN_LENGTH) throw fail('PASSWORD_WEAK', `The new password needs at least ${MIN_LENGTH} characters.`)
  if (password.length > MAX_LENGTH) throw fail('PASSWORD_WEAK', `The new password has more than ${MAX_LENGTH} characters.`)
  if (hasControl(password, true)) throw fail('PASSWORD_WEAK', 'The new password contains a NUL character.')
  if (password.trim() === '') throw fail('PASSWORD_WEAK', 'The new password is only spaces.')
  return { address, current, password }
}

// ---- lock and write -------------------------------------------------------

// The lock is <passdb>.lock, made with an exclusive create. Only its owner
// removes it, and only after checking it is still the file it created.
// A lock counts as stale when it is older than 60 s and the pid in it is
// not running. To break it, a process renames it to a name of its own, checks
// the renamed file is the stale one it saw (same device, inode and mtime),
// and only then removes it. If it moved a different file, it puts that file
// back. No process ever removes a path it did not create.

function sameLock(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.mtimeMs === b.mtimeMs
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

// Move lockFile to a name only this call uses. Remove it when it is the
// expected file; otherwise put it back, unless a new lock took its place.
function removeIfSame(lockFile, expected) {
  const aside = `${lockFile}.${process.pid}-${crypto.randomBytes(6).toString('hex')}`
  try {
    fs.renameSync(lockFile, aside)
  } catch (err) {
    if (err.code === 'ENOENT') return false
    throw err
  }
  const st = fs.lstatSync(aside)
  if (sameLock(st, expected)) {
    fs.unlinkSync(aside)
    return true
  }
  try {
    fs.linkSync(aside, lockFile)
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  fs.unlinkSync(aside)
  return false
}

function breakStale(lockFile, staleMs) {
  let st
  try {
    st = fs.lstatSync(lockFile)
  } catch (err) {
    if (err.code === 'ENOENT') return
    throw err
  }
  if (Date.now() - st.mtimeMs <= staleMs) return
  let pid = 0
  try { pid = Number(fs.readFileSync(lockFile, 'utf8').trim()) } catch { /* gone or unreadable: judge by age */ }
  // Changes in this process run one at a time, so an old lock with our own
  // pid is a leftover, not a live change.
  if (pid !== process.pid && pidAlive(pid)) return
  removeIfSame(lockFile, st)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function lock(file, { wait, staleMs }) {
  const lockFile = file + '.lock'
  const deadline = Date.now() + wait
  for (;;) {
    let fd = null
    try {
      fd = fs.openSync(lockFile, 'wx', 0o600)
    } catch (err) {
      if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') {
        throw fail('UNAVAILABLE', 'boomail cannot create the passdb lock file.', err)
      }
      if (err.code !== 'EEXIST') throw err
    }
    if (fd !== null) {
      let st
      try {
        fs.writeSync(fd, `${process.pid}\n`)
        st = fs.fstatSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      return {
        held: () => {
          try { return sameLock(fs.lstatSync(lockFile), st) } catch { return false }
        },
        release: () => removeIfSame(lockFile, st)
      }
    }
    breakStale(lockFile, staleMs)
    if (Date.now() >= deadline) throw fail('BUSY', 'passdb is locked by another change. Try again.')
    await sleep(100)
  }
}

function writeAtomic(file, data, st) {
  const dir = path.dirname(file)
  const tmp = path.join(dir, `.${path.basename(file)}.boomail-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try {
    fs.writeSync(fd, data)
    // Keep the group, so Dovecot can still read the file. Root also keeps the owner.
    const root = process.getuid?.() === 0
    const now = fs.fstatSync(fd)
    if (now.gid !== st.gid || (root && now.uid !== st.uid)) {
      try {
        fs.fchownSync(fd, root ? st.uid : now.uid, st.gid)
      } catch (err) {
        throw fail('ERROR', "boomail cannot give the new passdb the old file's group.", err)
      }
    }
    fs.fchmodSync(fd, st.mode & 0o7777)
    fs.fsyncSync(fd)
  } catch (err) {
    fs.closeSync(fd)
    fs.rmSync(tmp, { force: true })
    throw err
  }
  fs.closeSync(fd)
  try {
    fs.renameSync(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
  const dfd = fs.openSync(dir, 'r')
  try { fs.fsyncSync(dfd) } finally { fs.closeSync(dfd) }
}

function edit(file, { address, current, password }, held) {
  const st = fs.lstatSync(file)
  if (!st.isFile()) throw fail('ERROR', 'passdb is not a regular file.')
  // latin1 keeps every byte as it is.
  const lines = fs.readFileSync(file).toString('latin1').split('\n')
  const want = address.toLowerCase()
  const hits = []
  lines.forEach((line, i) => {
    if (line === '' || line.startsWith('#')) return
    const colon = line.indexOf(':')
    const user = colon === -1 ? line : line.slice(0, colon)
    if (user.toLowerCase() === want) hits.push(i)
  })
  if (hits.length === 0) throw fail('PASSWORD_WRONG', 'The address or the current password is wrong.')
  if (hits.length > 1) throw fail('ERROR', 'passdb has more than one entry for this address.')

  const line = lines[hits[0]]
  const colon = line.indexOf(':')
  if (colon === -1) throw fail('ERROR', 'The passdb entry has no password field.')
  const rest = line.slice(colon + 1)
  const end = rest.indexOf(':')
  const field = end === -1 ? rest : rest.slice(0, end)
  const tail = end === -1 ? '' : rest.slice(end)
  if (!checkPassword(current, field)) throw fail('PASSWORD_WRONG', 'The address or the current password is wrong.')

  lines[hits[0]] = line.slice(0, colon + 1) + newHash(password) + tail
  // Write only while the lock is still ours.
  if (!held()) throw fail('BUSY', 'passdb is locked by another change. Try again.')
  writeAtomic(file, Buffer.from(lines.join('\n'), 'latin1'), st)
}

// UNAVAILABLE when passdb is missing or boomail cannot write it and its directory.
function checkSetup(file) {
  let st
  try {
    st = fs.lstatSync(file)
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR' || err.code === 'EACCES') throw fail('UNAVAILABLE', 'passdb is missing.', err)
    throw err
  }
  if (st.isSymbolicLink()) throw fail('ERROR', 'passdb is a symlink.')
  if (!st.isFile()) throw fail('ERROR', 'passdb is not a regular file.')
  try {
    fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK)
    fs.accessSync(path.dirname(file), fs.constants.W_OK | fs.constants.X_OK)
  } catch (err) {
    throw fail('UNAVAILABLE', 'boomail cannot write passdb or its directory.', err)
  }
}

// file: the passdb path. lockWait and staleMs are for tests.
export function createPassdb({ file = PASSDB, lockWait = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = {}) {
  file = path.resolve(file)
  let queue = Promise.resolve()

  async function changeNow(input) {
    let lk = null
    try {
      const checked = checkInput(input)
      checkSetup(file)
      lk = await lock(file, { wait: lockWait, staleMs })
      edit(file, checked, lk.held)
    } catch (err) {
      if (err instanceof PassdbError) throw err
      throw fail('ERROR', `Could not change the password: ${err.code || 'error'}`, err)
    } finally {
      if (lk) {
        try { lk.release() } catch { /* the lock goes stale and a later change clears it */ }
      }
    }
  }

  return {
    file,
    // Changes in this process run one at a time.
    change(input) {
      const run = queue.then(() => changeNow(input))
      queue = run.catch(() => {})
      return run
    }
  }
}
