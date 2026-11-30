import { describe, it, expect, vi, afterEach } from 'vitest'
import { statSync, readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { seal, open, randomId } from '../server/lib/crypto.js'
import { createRateLimiter } from '../server/lib/rate-limit.js'
import { formatAuthFailure, logAuthFailure } from '../server/lib/auth-log.js'
import { createPrefsStore, repair } from '../server/lib/prefs-store.js'
import { createSessionStore } from '../server/lib/sessions.js'
import { createUploads } from '../server/lib/uploads.js'
import { createAdapter, setLoader, lazyAdapter } from '../server/lib/adapters.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { MAIL_STORE } from '#shared/adapters.js'
import { fakeBackend, PASSWORD, tempDir } from './helpers.js'

afterEach(() => setLoader())

describe('crypto', () => {
  it('seals and opens a password', () => {
    const box = seal('pässword')
    expect(box.data.toString('utf8')).not.toContain('pässword')
    expect(open(box)).toBe('pässword')
  })
  it('rejects a changed box', () => {
    const box = seal('x')
    const bad = { ...box, data: Buffer.from(box.data.map(b => b ^ 1)) }
    expect(() => open(bad)).toThrow()
  })
  it('makes 256-bit ids', () => {
    expect(randomId()).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(randomId()).not.toBe(randomId())
  })
})

describe('rate limiter', () => {
  it('blocks after 5 failures in 5 minutes, per key', () => {
    let t = 0
    const rl = createRateLimiter({ now: () => t })
    for (let i = 0; i < 4; i++) rl.fail(['ip:a', 'user:x'])
    expect(rl.blocked(['ip:a'])).toBe(false)
    rl.fail(['ip:a', 'user:x'])
    expect(rl.blocked(['ip:a'])).toBe(true)
    expect(rl.blocked(['ip:b', 'user:x'])).toBe(true)
    expect(rl.blocked(['ip:b', 'user:y'])).toBe(false)
    expect(rl.retryAfter(['ip:a'])).toBe(300)
    t = 5 * 60 * 1000
    expect(rl.blocked(['ip:a', 'user:x'])).toBe(false)
  })
  it('reset clears one key', () => {
    const rl = createRateLimiter()
    for (let i = 0; i < 5; i++) rl.fail(['user:x'])
    rl.reset('user:x')
    expect(rl.blocked(['user:x'])).toBe(false)
  })
})

describe('auth log', () => {
  // The stock fail2ban squirrelmail filter.
  const datepattern = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})/
  const failregex = /^ \[LOGIN_ERROR\].*from (\S+): Unknown user or password incorrect\.$/

  it('writes the line fail2ban reads for SquirrelMail', () => {
    const line = formatAuthFailure({ user: 'dan@example.com', ip: '203.0.113.9', date: new Date(2026, 10, 15, 22, 1, 5) })
    expect(line).toBe('11/15/2026 22:01:05 [LOGIN_ERROR] dan@example.com (boomail) from 203.0.113.9: Unknown user or password incorrect.')
    const rest = line.replace(datepattern, '')
    expect(rest.match(failregex)[1]).toBe('203.0.113.9')
  })
  it('cannot be split by a crafted name', () => {
    const line = formatAuthFailure({ user: 'a\nfrom 1.1.1.1: x', ip: '10.0.0.1' })
    expect(line).not.toContain('\n')
    expect(line.replace(datepattern, '').match(failregex)[1]).toBe('10.0.0.1')
  })
  it('appends to a file, else stderr', () => {
    const t = tempDir()
    const file = join(t.dir, 'auth.log')
    logAuthFailure({ user: 'a@b.co', ip: '1.2.3.4', file })
    logAuthFailure({ user: 'a@b.co', ip: '1.2.3.5', file })
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(2)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    logAuthFailure({ user: 'a@b.co', ip: '1.2.3.4' })
    expect(err.mock.calls[0][0]).toContain('[LOGIN_ERROR] a@b.co')
    t.remove()
  })
})

describe('prefs store', () => {
  const setup = () => {
    const t = tempDir()
    const warn = vi.fn()
    return { t, store: createPrefsStore({ dir: t.dir, log: warn }), warn }
  }

  const offered = user => ({ ...defaultPrefs(), identities: { addresses: [{ email: user, name: '', signature: '', replyTo: '', default: true }] } })

  it('gives defaults to a new user, with the login address as the From address', () => {
    const { t, store } = setup()
    expect(store.read('New@Example.com')).toEqual(offered('new@example.com'))
    expect(store.getSection('new@example.com', 'identities'))
      .toEqual({ addresses: [{ email: 'new@example.com', name: '', signature: '', replyTo: '', default: true }] })
    t.remove()
  })

  it('stores the offered login address on the next save', async () => {
    const { t, store } = setup()
    await store.setSection('a@b.co', 'notify', { browser: false })
    const disk = JSON.parse(readFileSync(store.file('a@b.co'), 'utf8'))
    expect(disk.identities.addresses).toEqual([{ email: 'a@b.co', name: '', signature: '', replyTo: '', default: true }])
    t.remove()
  })

  it('turns an old identities array into the new shape and writes it back on the next save', async () => {
    const { t, store, warn } = setup()
    const dir = join(t.dir, 'users/a@b.co')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'prefs.json')
    writeFileSync(file, JSON.stringify({
      identities: [
        { name: 'Jo Old', email: 'jo@old.example', replyTo: '', signature: 'Old sig', default: false },
        { name: 'Jo Main', email: 'jo@example.com', replyTo: 'r@example.com', signature: 'Main sig', default: true },
        { name: 'Jo Wild', email: '*@jo.example.com', signature: 'Wild sig' }
      ]
    }))
    const want = {
      addresses: [
        { email: 'jo@old.example', name: 'Jo Old', signature: 'Old sig', replyTo: '', default: false },
        { email: 'jo@example.com', name: 'Jo Main', signature: 'Main sig', replyTo: 'r@example.com', default: true },
        { email: '*@jo.example.com', name: 'Jo Wild', signature: 'Wild sig', replyTo: '', default: false }
      ]
    }
    expect(store.read('a@b.co').identities).toEqual(want)
    expect(warn).not.toHaveBeenCalled()
    await store.setSection('a@b.co', 'layout', { foldersWidth: 200 })
    expect(JSON.parse(readFileSync(file, 'utf8')).identities).toEqual(want)
    t.remove()
  })

  it('stores one file per lowercase address, mode 0600', async () => {
    const { t, store } = setup()
    await store.setSection('Joe@Example.COM', 'layout', { foldersWidth: 200 })
    const file = join(t.dir, 'users/joe@example.com/prefs.json')
    expect(store.file('JOE@example.com')).toBe(file)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(file, 'utf8')).layout.foldersWidth).toBe(200)
    expect(store.read('joe@example.com').layout.foldersWidth).toBe(200)
    expect(readdirSync(join(t.dir, 'users/joe@example.com'))).toEqual(['prefs.json'])
    t.remove()
  })

  it('setSection changes only its section', async () => {
    const { t, store } = setup()
    await store.setSection('a@b.co', 'display', { ...defaultPrefs().display, theme: 'boo2' })
    await store.setSection('a@b.co', 'layout', { foldersWidth: 300 })
    const doc = store.read('a@b.co')
    expect(doc.display.theme).toBe('boo2')
    expect(doc.layout.foldersWidth).toBe(300)
    t.remove()
  })

  it('keeps every write when writes overlap', async () => {
    const { t, store } = setup()
    await Promise.all([
      store.setSection('a@b.co', 'layout', { foldersWidth: 222 }),
      store.setSection('a@b.co', 'notify', { browser: false }),
      store.setSection('a@b.co', 'signature', { sigFirst: true })
    ])
    const doc = store.read('a@b.co')
    expect(doc.layout.foldersWidth).toBe(222)
    expect(doc.notify.browser).toBe(false)
    expect(doc.signature.sigFirst).toBe(true)
    t.remove()
  })

  it('rejects a bad section with BAD_REQUEST and a field', async () => {
    const { t, store } = setup()
    await expect(store.setSection('a@b.co', 'layout', { foldersWidth: 1 }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'foldersWidth' })
    expect(() => store.getSection('a@b.co', 'nope')).toThrow(/Unknown prefs section/)
    t.remove()
  })

  it('write fills defaults and returns the stored document', async () => {
    const { t, store } = setup()
    const out = await store.write('a@b.co', { display: { theme: 'dompie' } })
    expect(out.display.theme).toBe('dompie')
    expect(out.display.pageSize).toBe(50)
    expect(out.identities).toEqual({ addresses: [] })
    // The stored document has no address; reading it offers the login address.
    expect(store.read('a@b.co').identities.addresses[0].email).toBe('a@b.co')
    t.remove()
  })

  it('falls back to defaults for a broken file or section', () => {
    const { t, store, warn } = setup()
    const dir = join(t.dir, 'users/a@b.co')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'prefs.json'), '{ not json')
    expect(store.read('a@b.co')).toEqual(offered('a@b.co'))
    writeFileSync(join(dir, 'prefs.json'), JSON.stringify({ display: { theme: 'BAD ID' }, layout: { foldersWidth: 300 }, zap: 1 }))
    const doc = store.read('a@b.co')
    expect(doc.display).toEqual(defaultPrefs().display)
    expect(doc.layout.foldersWidth).toBe(300)
    expect(warn).toHaveBeenCalled()
    t.remove()
  })

  it('turns an old three-pane layout into foldersWidth and writes it back on the next save', async () => {
    const { t, store, warn } = setup()
    const dir = join(t.dir, 'users/a@b.co')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'prefs.json')
    writeFileSync(file, JSON.stringify({ layout: { paneWidths: [240, 520] }, notify: { browser: false } }))
    expect(store.read('a@b.co').layout).toEqual({ foldersWidth: 240 })
    expect(warn).not.toHaveBeenCalled()
    await store.setSection('a@b.co', 'notify', { browser: true })
    expect(JSON.parse(readFileSync(file, 'utf8')).layout).toEqual({ foldersWidth: 240 })
    for (const [old, width] of [[[50, 9], 120], [[5000, 1], 800], [[200.6, 1], 201]]) {
      writeFileSync(file, JSON.stringify({ layout: { paneWidths: old } }))
      expect(store.read('a@b.co').layout.foldersWidth).toBe(width)
    }
    writeFileSync(file, JSON.stringify({ layout: { foldersWidth: 300, splitter: 'x', paneWidths: [1, 2] } }))
    expect(store.read('a@b.co').layout).toEqual({ foldersWidth: 300 })
    writeFileSync(file, JSON.stringify({ layout: { paneWidths: 'bad' } }))
    expect(store.read('a@b.co').layout).toEqual({ foldersWidth: 190 })
    t.remove()
  })

  it('refuses an unsafe address', () => {
    const { t, store } = setup()
    expect(() => store.read('../etc@x')).toThrow()
    t.remove()
  })

  it('repair drops the removed prefixSig and deleteMoveNext options and keeps the rest', () => {
    const warns = []
    const doc = repair({ signature: { prefixSig: true, sigFirst: true }, compose: { deleteMoveNext: false, requestMdn: true } }, w => warns.push(w))
    expect(doc.signature).toEqual({ enabled: true, sigFirst: true })
    expect(doc.compose.requestMdn).toBe(true)
    expect(doc.compose).not.toHaveProperty('deleteMoveNext')
    expect(warns).toEqual([])
  })

  it('repair drops the removed fullDate, showHtmlDefault and showInlineImages options and keeps the rest', () => {
    const warns = []
    const doc = repair({ display: { fullDate: true, showHtmlDefault: false, showInlineImages: false, pageSize: 200, hour24: true } }, w => warns.push(w))
    expect(doc.display).toEqual({ ...defaultPrefs().display, pageSize: 200, hour24: true })
    expect(doc.display).not.toHaveProperty('fullDate')
    expect(warns).toEqual([])
  })

  it('repair keeps valid sections', () => {
    expect(repair(null)).toEqual(defaultPrefs())
    expect(repair({ notify: { browser: false } }).notify.browser).toBe(false)
  })
})

describe('uploads', () => {
  it('stores data on disk and removes it', () => {
    const t = tempDir()
    const dir = join(t.dir, 'sess')
    const u = createUploads({ dir })
    const a = u.add({ name: 'a.txt', type: 'text/plain', data: new TextEncoder().encode('hello') })
    expect(a).toMatchObject({ name: 'a.txt', size: 5, type: 'text/plain' })
    expect(a.id).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(statSync(join(dir, a.id)).mode & 0o777).toBe(0o600)
    expect(new TextDecoder().decode(u.get(a.id).data)).toBe('hello')
    expect(u.list()).toEqual([a])
    u.remove(a.id)
    expect(() => u.get(a.id)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    expect(() => u.remove(a.id)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    u.add({ name: 'b', data: new Uint8Array(3) })
    u.clear()
    expect(existsSync(dir)).toBe(false)
    t.remove()
  })
  it('removes uploads older than 24 h', () => {
    let now = 0
    const u = createUploads({ now: () => now })
    u.add({ name: 'old', data: new Uint8Array(1) })
    now = 1000
    const b = u.add({ name: 'new', data: new Uint8Array(1) })
    now = 24 * 3600 * 1000 + 500
    u.removeOlderThan(24 * 3600 * 1000)
    expect(u.list()).toEqual([b])
  })
})

describe('adapter factory', () => {
  it('loads the backend module and calls its factory', async () => {
    const log = []
    setLoader('fake', async () => fakeBackend(log))
    const s = await createAdapter('mailStore', { backend: 'fake', user: 'a@b.co', password: PASSWORD, config: { x: 1 } })
    expect((await s.listFolders({})).delimiter).toBe('.')
    expect(log[0]).toMatchObject({ create: 'mailStore', user: 'a@b.co', config: { x: 1 } })
  })
  it('accepts a default export', async () => {
    setLoader('real', async () => ({ default: fakeBackend() }))
    const s = await createAdapter('sieve', { backend: 'real', user: 'a@b.co', password: 'x' })
    expect(await s.listScripts()).toEqual([])
  })
  it('says when a backend is missing', async () => {
    setLoader('fake', async () => { throw new Error('Cannot find module') })
    await expect(createAdapter('mailStore', { backend: 'fake' })).rejects.toMatchObject({ code: 'INTERNAL' })
    setLoader('fake', async () => ({}))
    await expect(createAdapter('mailStore', { backend: 'fake' })).rejects.toThrow(/createMailStore/)
  })
  it('lazyAdapter opens once and has every method', async () => {
    const open = vi.fn(async () => ({ status: async f => f }))
    const a = lazyAdapter(MAIL_STORE, open)
    expect(Object.keys(a).sort()).toEqual(Object.keys(MAIL_STORE.methods).sort())
    expect(await a.status('INBOX')).toBe('INBOX')
    await a.close()
    expect(open).toHaveBeenCalledTimes(1)
  })
})

describe('session store', () => {
  const make = (opts = {}) => {
    const log = []
    setLoader('fake', async () => fakeBackend(log))
    let t = 1000
    const store = createSessionStore({ now: () => t, ...opts })
    return { store, log, tick: ms => { t += ms } }
  }

  it('keeps the password sealed', () => {
    const { store } = make()
    const rec = store.create('a@b.co', PASSWORD)
    expect(JSON.stringify(store.view(rec))).not.toContain(PASSWORD)
    expect(store.view(rec)).toEqual({ id: rec.id, user: 'a@b.co', createdAt: 1000, lastSeen: 1000 })
    expect(store.password(rec)).toBe(PASSWORD)
  })

  it('ends a session after 8 h idle', async () => {
    const { store, tick } = make()
    const rec = store.create('a@b.co', PASSWORD)
    tick(7 * 3600 * 1000)
    store.touch(store.get(rec.id))
    tick(7 * 3600 * 1000)
    expect(store.get(rec.id)).toBe(rec)
    tick(8 * 3600 * 1000)
    expect(store.get(rec.id)).toBe(null)
    expect(store.size).toBe(0)
  })

  it('opens each adapter once, reuses it and closes it at the end', async () => {
    const { store, log } = make()
    const ended = vi.fn()
    store.onEnd(ended)
    const rec = store.create('a@b.co', PASSWORD)
    const m = store.adapter(rec, 'mailStore')
    expect(store.adapter(rec, 'mailStore')).toBe(m)
    await m.listFolders({})
    await m.status('INBOX')
    await store.adapter(rec, 'sieve').listScripts()
    expect(log.filter(x => x.create)).toHaveLength(2)
    expect(log[0].password).toBe(PASSWORD)
    await store.end(rec)
    expect(log.filter(x => x.close).map(x => x.close).sort()).toEqual(['mailStore', 'sieve'])
    expect(ended).toHaveBeenCalledWith({ id: rec.id, user: 'a@b.co', reason: 'logout' })
    await expect(m.status('INBOX')).rejects.toThrow()
    await store.end(rec) // twice is fine
  })

  it('tries again after a failed open', async () => {
    const { store } = make()
    const rec = store.create('a@b.co', 'wrong')
    const m = store.adapter(rec, 'mailStore')
    await expect(m.status('INBOX')).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    expect(rec.opened.mailStore).toBeUndefined()
  })

  it('sweep ends idle sessions and old uploads', async () => {
    const { store, tick } = make()
    const ended = vi.fn()
    store.onEnd(ended)
    const a = store.create('a@b.co', PASSWORD)
    tick(4 * 3600 * 1000)
    const b = store.create('b@b.co', PASSWORD)
    b.uploads.add({ name: 'x', data: new Uint8Array(1) })
    tick(4 * 3600 * 1000)
    await store.sweep()
    expect(ended).toHaveBeenCalledWith(expect.objectContaining({ id: a.id, reason: 'expired' }))
    expect(store.size).toBe(1)
    store.touch(b)
    tick(21 * 3600 * 1000)
    store.touch(b)
    await store.sweep()
    expect(b.uploads.list()).toEqual([])
  })
})
