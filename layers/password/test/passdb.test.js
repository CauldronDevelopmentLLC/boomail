// Tests for server/lib/passdb.js against temp passdb files. The race tests
// also run changes in separate processes, as several boomail servers would.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPassdb, sha512Crypt, md5Crypt, checkPassword, PassdbError } from '../server/lib/passdb.js'

const MODULE = fileURLToPath(new URL('../server/lib/passdb.js', import.meta.url))

// Known crypt vectors for "Hello world!": sha512-crypt from Drepper's spec,
// md5-crypt from `openssl passwd -1 -salt saltstr`.
const HELLO = 'Hello world!'
const SHA512_HELLO = '$6$saltstring$svn8UoSVapNtMuq1ukKS4tPQd8iKwSMHWjl/O817G3uBnIFNjnQJuesI68u4OTLiBFdcbYEdFCoEOfaS35inz1'
const SHA512_HELLO_ROUNDS = '$6$rounds=10000$saltstringsaltst$OW1/O6BYHV6BcXZu8QVeXbDWra3Oeqh0sbHbbMCVNSnCM/UrjmM0Dp8vOuZeHBy/YTBmSK6H9qs/y3RnOaw5v.'
const MD5_HELLO = '$1$saltstr$QM9HTGmcCulEKt42JFhZ/.'

const PASSDB = [
  '# test passdb',
  `alice@example.com:{SHA512-CRYPT}${SHA512_HELLO}:`,
  `bob@example.com:${MD5_HELLO}:`,
  `carol@example.com:{SHA512-CRYPT}${SHA512_HELLO_ROUNDS}::1000:1000::/home/carol::userdb_quota_rule=*:storage=1G`,
  `dave:{SHA512-CRYPT}${SHA512_HELLO}`,
  `erin@example.com:{PLAIN}${HELLO}:`,
  'latin1 \xe9 bytes:keep me',
  ''
].join('\n')

const NASTY = [
  'slash/slash/slash',
  'amp&amp&\\1\\0',
  'with spaces in it',
  'quotes "double" and \'single\'',
  'line one\nline two\n',
  'colon:and:hash#and$dollar',
  'üñíçødé pässwörd',
  's/^alice.*/x/g;e'
]

let dir, file, db

const raw = () => fs.readFileSync(file, 'latin1')
const lines = () => raw().split('\n')
const entry = user => lines().find(l => l.split(':')[0] === user)
const hashOf = user => entry(user).split(':')[1]

// The passdb code of a change: 'OK' or the PassdbError code.
async function code(input, d = db) {
  try {
    await d.change(input)
    return 'OK'
  } catch (err) {
    if (!(err instanceof PassdbError)) throw err
    return err.code
  }
}

function openssl6(password, salt) {
  const r = spawnSync('openssl', ['passwd', '-6', '-salt', salt, '-stdin'], { input: password + '\n', encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

// A pid that is not running: a child that has already exited.
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid

function staleLock(pid) {
  fs.writeFileSync(file + '.lock', `${pid}\n`)
  const old = new Date(Date.now() - 5 * 60 * 1000)
  fs.utimesSync(file + '.lock', old, old)
}

// One change in its own process. Resolves to 'OK' or the PassdbError code.
function changeInProcess(input) {
  const script = `
    import { createPassdb } from ${JSON.stringify(MODULE)}
    const input = JSON.parse(process.env.PASSDB_INPUT)
    try { await createPassdb({ file: process.env.PASSDB_FILE }).change(input); console.log('OK') }
    catch (err) { console.log(err.code || 'THROW') }
  `
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, PASSDB_FILE: file, PASSDB_INPUT: JSON.stringify(input) }
    })
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.on('close', () => resolve(out.trim()))
  })
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-passdb-'))
  file = path.join(dir, 'passdb')
  fs.writeFileSync(file, PASSDB, { encoding: 'latin1', mode: 0o640 })
  fs.chmodSync(file, 0o640)
  db = createPassdb({ file })
})

afterEach(() => {
  fs.chmodSync(dir, 0o700)
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('crypt', () => {
  it('matches the published vectors', () => {
    expect(sha512Crypt(HELLO, 'saltstring')).toBe(SHA512_HELLO)
    expect(sha512Crypt(HELLO, 'saltstringsaltst', 10000)).toBe(SHA512_HELLO_ROUNDS)
    expect(md5Crypt(HELLO, 'saltstr')).toBe(MD5_HELLO)
  })

  it('checks each supported scheme', () => {
    expect(checkPassword(HELLO, `{SHA512-CRYPT}${SHA512_HELLO}`)).toBe(true)
    expect(checkPassword(HELLO, `{CRYPT}${SHA512_HELLO}`)).toBe(true)
    expect(checkPassword(HELLO, SHA512_HELLO_ROUNDS)).toBe(true)
    expect(checkPassword(HELLO, `{MD5-CRYPT}${MD5_HELLO}`)).toBe(true)
    expect(checkPassword('Hello world?', `{SHA512-CRYPT}${SHA512_HELLO}`)).toBe(false)
    expect(checkPassword('Hello world?', MD5_HELLO)).toBe(false)
    expect(() => checkPassword(HELLO, `{PLAIN}${HELLO}`)).toThrow(PassdbError)
  })
})

describe('passdb change', () => {
  it('changes a SHA512-CRYPT entry and keeps every other line byte for byte', async () => {
    const before = lines()
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('OK')
    const after = lines()
    expect(after.length).toBe(before.length)
    after.forEach((l, i) => { if (i !== 1) expect(l).toBe(before[i]) })
    expect(after[1]).toMatch(/^alice@example\.com:\{SHA512-CRYPT\}\$6\$[./0-9A-Za-z]{16}\$[./0-9A-Za-z]{86}:$/)
    expect(raw().endsWith('keep me\n')).toBe(true)
  })

  it('writes a hash that OpenSSL agrees with', async () => {
    const password = 'quotes "double" and \'single\' / & spaces'
    expect(await code({ address: 'alice@example.com', current: HELLO, password })).toBe('OK')
    const stored = hashOf('alice@example.com').replace('{SHA512-CRYPT}', '')
    const salt = stored.split('$')[2]
    const expected = openssl6(password, salt)
    if (expected === null) return // no openssl here; the round-trip tests still cover the hash
    expect(stored).toBe(expected)
  })

  it.each(NASTY)('handles the password %j', async password => {
    expect(await code({ address: 'alice@example.com', current: HELLO, password })).toBe('OK')
    // The new password works as the current one and the old one does not.
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'another one' })).toBe('PASSWORD_WRONG')
    expect(await code({ address: 'alice@example.com', current: password, password: 'another one' })).toBe('OK')
    expect(lines().length).toBe(PASSDB.split('\n').length)
    expect(entry('bob@example.com')).toBe(`bob@example.com:${MD5_HELLO}:`)
  })

  it('checks a legacy MD5-CRYPT entry and upgrades it to SHA512-CRYPT', async () => {
    expect(await code({ address: 'bob@example.com', current: HELLO, password: 'brand new pw' })).toBe('OK')
    expect(hashOf('bob@example.com')).toMatch(/^\{SHA512-CRYPT\}\$6\$/)
    expect(await code({ address: 'bob@example.com', current: 'brand new pw', password: 'brand new pw 2' })).toBe('OK')
  })

  it('checks a hash with rounds= and keeps the extra fields of the line', async () => {
    expect(await code({ address: 'carol@example.com', current: HELLO, password: 'carol new pw' })).toBe('OK')
    const fields = entry('carol@example.com').split(':')
    expect(fields[1]).toMatch(/^\{SHA512-CRYPT\}\$6\$/)
    expect(fields.slice(2).join(':')).toBe(':1000:1000::/home/carol::userdb_quota_rule=*:storage=1G')
  })

  it('handles an entry with no domain and no trailing colon', async () => {
    expect(await code({ address: 'dave', current: HELLO, password: 'dave new pw' })).toBe('OK')
    expect(entry('dave')).toMatch(/^dave:\{SHA512-CRYPT\}\$6\$[^:]+$/)
  })

  it('matches the address without regard to case', async () => {
    expect(await code({ address: 'Alice@Example.COM', current: HELLO, password: 'new password 1' })).toBe('OK')
    expect(entry('alice@example.com')).toBeTruthy()
  })

  it('keeps the file mode and group and leaves no temp or lock files', async () => {
    const gid = fs.statSync(file).gid
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('OK')
    expect(fs.statSync(file).mode & 0o777).toBe(0o640)
    expect(fs.statSync(file).gid).toBe(gid)
    expect(fs.readdirSync(dir)).toEqual(['passdb'])
  })

  it('replaces the file atomically: a new inode, never an in-place write', async () => {
    const before = fs.statSync(file).ino
    const held = fs.openSync(file, 'r') // a reader that opened the old file
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('OK')
    expect(fs.statSync(file).ino).not.toBe(before)
    const buf = Buffer.alloc(PASSDB.length)
    fs.readSync(held, buf, 0, buf.length, 0)
    fs.closeSync(held)
    expect(buf.toString('latin1')).toBe(PASSDB) // the old file stays whole
  })

  it('refuses a wrong current password and an unknown address the same way', async () => {
    const wrong = await db.change({ address: 'alice@example.com', current: 'nope', password: 'new password 1' }).catch(e => e)
    const unknown = await db.change({ address: 'zed@example.com', current: HELLO, password: 'new password 1' }).catch(e => e)
    expect(wrong.code).toBe('PASSWORD_WRONG')
    expect(unknown.code).toBe('PASSWORD_WRONG')
    expect(wrong.message).toBe(unknown.message)
    expect(raw()).toBe(PASSDB)
  })

  it('refuses an address with two entries', async () => {
    fs.appendFileSync(file, `ALICE@example.com:{SHA512-CRYPT}${SHA512_HELLO}:\n`)
    const before = raw()
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('ERROR')
    expect(raw()).toBe(before)
  })

  it('refuses a stored hash it cannot check', async () => {
    expect(await code({ address: 'erin@example.com', current: HELLO, password: 'new password 1' })).toBe('ERROR')
    expect(raw()).toBe(PASSDB)
  })

  it.each([
    ['too short', '1234567'],
    ['too long', 'x'.repeat(1025)],
    ['a NUL byte', 'abcdefgh\u0000ijk'],
    ['only spaces', '          ']
  ])('refuses a new password that is %s', async (_, password) => {
    expect(await code({ address: 'alice@example.com', current: HELLO, password })).toBe('PASSWORD_WEAK')
    expect(raw()).toBe(PASSDB)
  })

  it.each([
    ['not an object', 'alice@example.com'],
    ['an array', []],
    ['a missing field', { address: 'alice@example.com', password: 'new password 1' }],
    ['an extra field', { address: 'alice@example.com', current: HELLO, password: 'new password 1', admin: true }],
    ['a number', { address: 'alice@example.com', current: 1, password: 'new password 1' }],
    ['a regexp address', { address: '.*', current: HELLO, password: 'new password 1' }],
    ['an address with a colon', { address: 'alice@example.com:x', current: HELLO, password: 'new password 1' }],
    ['an address with a newline', { address: 'alice@example.com\nbob@example.com', current: HELLO, password: 'new password 1' }],
    ['an address with a slash', { address: 'alice/x@example.com', current: HELLO, password: 'new password 1' }],
    ['a lone surrogate', { address: 'alice@example.com', current: HELLO, password: 'new password \uD800' }],
    ['too much input', { address: 'alice@example.com', current: 'x'.repeat(20000), password: 'new password 1' }]
  ])('refuses %s', async (_, input) => {
    expect(await code(input)).toBe('BAD_INPUT')
    expect(raw()).toBe(PASSDB)
  })

  it('is not set up when passdb is missing', async () => {
    const missing = createPassdb({ file: path.join(dir, 'nope') })
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' }, missing)).toBe('UNAVAILABLE')
  })

  it.skipIf(process.getuid?.() === 0)('is not set up without write access to passdb or its directory', async () => {
    fs.chmodSync(file, 0o440)
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('UNAVAILABLE')
    fs.chmodSync(file, 0o640)
    fs.chmodSync(dir, 0o500)
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('UNAVAILABLE')
    fs.chmodSync(dir, 0o700)
    expect(raw()).toBe(PASSDB)
  })

  it('refuses a passdb that is a symlink', async () => {
    const real = path.join(dir, 'real')
    fs.renameSync(file, real)
    fs.symlinkSync(real, file)
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('ERROR')
    expect(fs.readFileSync(real, 'latin1')).toBe(PASSDB)
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true)
  })

  it('never runs a shell, sed or a regexp built from input', () => {
    const src = fs.readFileSync(MODULE, 'utf8')
    expect(src).not.toMatch(/child_process|execSync|spawn|\bsed\b/)
    expect(src).not.toMatch(/new RegExp\(/)
    expect(src.match(/^import .* from '([^']+)'/gm).every(l => /from 'node:/.test(l))).toBe(true)
  })
})

describe('passdb lock', () => {
  it('waits for the lock and gives up with BUSY', async () => {
    fs.writeFileSync(file + '.lock', '1\n')
    const short = createPassdb({ file, lockWait: 300 })
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' }, short)).toBe('BUSY')
    expect(raw()).toBe(PASSDB)
    expect(fs.existsSync(file + '.lock')).toBe(true) // another process's lock stays
  })

  it('clears a stale lock whose pid is gone', async () => {
    staleLock(deadPid())
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' })).toBe('OK')
    expect(fs.readdirSync(dir)).toEqual(['passdb'])
  })

  it('keeps an old lock while its pid still runs', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'])
    try {
      staleLock(child.pid)
      const short = createPassdb({ file, lockWait: 300 })
      expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' }, short)).toBe('BUSY')
      expect(fs.readFileSync(file + '.lock', 'utf8')).toBe(`${child.pid}\n`)
      expect(raw()).toBe(PASSDB)
    } finally {
      child.kill()
    }
  })

  it('does not break a fresh lock even when its pid is gone', async () => {
    fs.writeFileSync(file + '.lock', `${deadPid()}\n`)
    const short = createPassdb({ file, lockWait: 300 })
    expect(await code({ address: 'alice@example.com', current: HELLO, password: 'new password 1' }, short)).toBe('BUSY')
    expect(fs.existsSync(file + '.lock')).toBe(true)
  })

  it('runs changes in one process one at a time', async () => {
    const changes = [
      ['alice@example.com', 'alice new pw 1'],
      ['bob@example.com', 'bob new pw 12'],
      ['carol@example.com', 'carol new pw 1'],
      ['dave', 'dave new pw 12']
    ]
    const results = await Promise.all(changes.map(([address, password]) => code({ address, current: HELLO, password })))
    expect(results).toEqual(['OK', 'OK', 'OK', 'OK'])
    for (const [address, password] of changes) {
      expect(await code({ address, current: password, password: password + '!' })).toBe('OK')
    }
    expect(fs.readdirSync(dir)).toEqual(['passdb'])
  })

  it.each([
    ['no lock', false],
    ['a stale lock', true]
  ])('runs changes in separate processes one at a time with %s', async (_, stale) => {
    if (stale) staleLock(deadPid())
    const changes = [
      ['alice@example.com', 'alice new pw 1'],
      ['bob@example.com', 'bob new pw 12'],
      ['carol@example.com', 'carol new pw 1'],
      ['dave', 'dave new pw 12']
    ]
    const results = await Promise.all(changes.map(([address, password]) => changeInProcess({ address, current: HELLO, password })))
    expect(results).toEqual(['OK', 'OK', 'OK', 'OK'])
    // No change was lost: every new password works and every old one is gone.
    for (const [address, password] of changes) {
      expect(await code({ address, current: HELLO, password: 'x'.repeat(12) })).toBe('PASSWORD_WRONG')
      expect(await code({ address, current: password, password: password + '!' })).toBe('OK')
    }
    expect(lines().length).toBe(PASSDB.split('\n').length)
    expect(fs.readdirSync(dir)).toEqual(['passdb'])
  }, 20000)

  it('never removes a lock it did not create when the stale one was replaced', async () => {
    // 8 processes race to break the same stale lock. Each change must land.
    staleLock(deadPid())
    const users = ['alice@example.com', 'bob@example.com', 'carol@example.com', 'dave']
    const runs = []
    for (let i = 0; i < 8; i++) {
      const address = users[i % 4]
      runs.push(changeInProcess({ address, current: HELLO, password: `pw ${i} for ${address}` }))
    }
    const results = await Promise.all(runs)
    // Two runs per user: one changes it, the other then has the wrong current password.
    const byUser = users.map(u => results.filter((r, i) => users[i % 4] === u).sort())
    for (const codes of byUser) expect(codes).toEqual(['OK', 'PASSWORD_WRONG'])
    expect(fs.readdirSync(dir)).toEqual(['passdb'])
  }, 20000)
})
