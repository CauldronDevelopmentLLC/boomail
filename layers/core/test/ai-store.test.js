// useAiStore: the key encrypted under the server secret, the memory files
// with their caps and name checks, atomic writes and usage.jsonl. The same
// behaviour cases run on the shared in-memory stub, so core and the stub
// that the ai layer tests against cannot drift apart.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync, writeFileSync, statSync, readdirSync, existsSync, mkdirSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createAiStoreStub } from '#shared/server-helpers.js'
import { AI_STORE, MAX_CHAT_BYTES } from '#shared/ai-store.js'
import { createAiStore, aiDir, hasAiKey, encryptKey, decryptKey, writeAtomic, KEY_FILE } from '../server/lib/ai-store.js'
import { aiSecretKey, resetAiSecret, deriveKey } from '../server/lib/ai-secret.js'
import { tempDir } from './helpers.js'

const USER = 'Joe@Example.com'
const KEY = 'sk-or-v1-0123456789abcdef'
let tmp, secretFile, dataDir

beforeEach(() => {
  tmp = tempDir('boomail-ai-')
  dataDir = join(tmp.dir, 'data')
  secretFile = join(tmp.dir, 'secret')
  writeFileSync(secretFile, randomBytes(32), { mode: 0o600 })
  resetAiSecret()
})
afterEach(() => {
  tmp.remove()
  resetAiSecret()
})

const config = (o = {}) => ({ backend: 'real', dataDir, aiSecretFile: secretFile, ...o })
const real = (user = USER, cfg = config()) => createAiStore({ dataDir: cfg.dataDir, user, secretKey: () => aiSecretKey(cfg) })
const mode = p => statSync(p).mode & 0o777

// Behaviour both the real store and the shared stub must show.
const IMPLS = {
  core: () => real(),
  stub: () => createAiStoreStub()
}

describe.each(Object.keys(IMPLS))('AiStore contract (%s)', name => {
  const make = IMPLS[name]

  it('has every method', () => {
    const st = make()
    for (const m of AI_STORE.methods) expect(st[m], m).toBeTypeOf('function')
  })

  it('key: set, info with the last 4 characters, get, remove', async () => {
    const st = make()
    expect(await st.getKey()).toBe(null)
    expect(await st.keyInfo()).toEqual({ set: false, last4: null, updatedAt: null })
    const info = await st.setKey(KEY)
    expect(info).toMatchObject({ set: true, last4: 'cdef' })
    expect(info.updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    expect(await st.keyInfo()).toEqual(info)
    expect(await st.getKey()).toBe(KEY)
    await st.removeKey()
    expect(await st.getKey()).toBe(null)
    expect((await st.keyInfo()).set).toBe(false)
    await st.removeKey() // twice is fine
  })

  it('key: refuses what is not a key', async () => {
    const st = make()
    for (const bad of ['short', 'has space inside', 42, null]) {
      await expect(st.setKey(bad)).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
    }
  })

  it('memory: read empty, write, read back, sizes in bytes', async () => {
    const st = make()
    expect(await st.read('user')).toEqual({ scope: 'user', key: null, text: '', size: 0, max: 32768, updatedAt: null })
    const doc = await st.write('user', null, '# Me\nLikes tea ☕\n')
    expect(doc).toMatchObject({ scope: 'user', key: null, text: '# Me\nLikes tea ☕\n', size: 19, max: 32768 })
    expect(doc.updatedAt).toMatch(/Z$/)
    expect(await st.read('user')).toEqual(doc)
    const c = await st.write('address', 'ann@example.com', 'Ann: my sister')
    expect(c).toMatchObject({ scope: 'address', key: 'ann@example.com', text: 'Ann: my sister', max: 8192 })
    expect((await st.read('instructions')).max).toBe(8192)
  })

  it('memory: caps in UTF-8 bytes', async () => {
    const st = make()
    await expect(st.write('user', null, 'x'.repeat(32769))).rejects.toMatchObject({ code: 'TOO_LARGE', field: 'text' })
    await expect(st.write('instructions', null, 'é'.repeat(4097))).rejects.toMatchObject({ code: 'TOO_LARGE', field: 'text' })
    await expect(st.write('domain', 'example.com', 'x'.repeat(8193))).rejects.toMatchObject({ code: 'TOO_LARGE' })
    expect((await st.write('user', null, 'x'.repeat(32768))).size).toBe(32768)
    expect((await st.read('instructions')).text).toBe('')
  })

  it('memory: strict lowercase names, no paths', async () => {
    const st = make()
    const bad = [
      ['address', 'Ann@Example.com'], ['address', '../etc/passwd'], ['address', 'a/b@example.com'], ['address', '.hidden@example.com'],
      ['address', 'not-an-address'], ['address', ''], ['address', null], ['domain', 'Example.com'], ['domain', '../x.com'],
      ['domain', '.example.com'], ['domain', 'example'], ['domain', 'ex/ample.com'], ['user', 'key-not-allowed']
    ]
    for (const [scope, key] of bad) {
      await expect(st.write(scope, key, 'x'), `${scope} ${key}`).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
      await expect(st.read(scope, key), `${scope} ${key}`).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
    }
    await expect(st.read('nope')).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'scope' })
  })

  it('memory: empty text deletes a contact or domain file, empties the others', async () => {
    const st = make()
    await st.write('domain', 'example.com', 'Work')
    await st.write('user', null, 'x')
    expect((await st.list()).map(f => f.key)).toContain('example.com')
    expect(await st.write('domain', 'example.com', '')).toMatchObject({ text: '', size: 0, updatedAt: null })
    expect((await st.list()).map(f => f.key)).not.toContain('example.com')
    const u = await st.write('user', null, '')
    expect(u.text).toBe('')
    expect(u.updatedAt).not.toBe(null)
  })

  it('list: user and instructions always, then files by path', async () => {
    const st = make()
    expect(await st.list()).toEqual([
      { scope: 'user', key: null, size: 0, updatedAt: null },
      { scope: 'instructions', key: null, size: 0, updatedAt: null }
    ])
    await st.write('domain', 'b.example', 'bb')
    await st.write('address', 'zed@example.com', 'z')
    await st.write('address', 'ann@example.com', 'aaa')
    await st.write('instructions', null, 'Be brief.')
    const l = await st.list()
    expect(l.map(f => [f.scope, f.key, f.size])).toEqual([
      ['user', null, 0], ['instructions', null, 9],
      ['address', 'ann@example.com', 3], ['address', 'zed@example.com', 1], ['domain', 'b.example', 2]
    ])
    expect(l[1].updatedAt).toMatch(/Z$/)
  })

  it('usage: append fills the time; read by UTC month, oldest first', async () => {
    const st = make()
    await st.appendUsage({ time: '2026-10-31T23:59:59Z', model: 'meta/muse-ember', promptTokens: 1, completionTokens: 2, cost: 0.001 })
    await st.appendUsage({ time: '2026-11-01T00:00:00Z', model: 'meta/muse-ember', promptTokens: 3, completionTokens: 4, cost: null, toolCalls: 2 })
    await st.appendUsage({ time: '2026-11-02T08:00:00-08:00', kind: 'compact', model: 'meta/muse-ember', promptTokens: 5, completionTokens: 6, cost: 0 })
    await st.appendUsage({ model: 'openai/gpt-6.2-sol', promptTokens: 7, completionTokens: 8, cost: 0.5 })
    const nov = await st.readUsage('2026-11')
    expect(nov.map(l => l.promptTokens).filter(n => n < 7)).toEqual([3, 5])
    expect(nov[0]).toEqual({ time: '2026-11-01T00:00:00Z', kind: 'turn', model: 'meta/muse-ember', promptTokens: 3, completionTokens: 4, cost: null, toolCalls: 2 })
    expect((await st.readUsage('2026-10')).length).toBe(1)
    const now = new Date().toISOString().slice(0, 7)
    // An explicit time: undefined is filled too (core; the shared stub not yet).
    if (name === 'core') {
      await st.appendUsage({ time: undefined, model: 'meta/muse-ember', promptTokens: 9, completionTokens: 0, cost: null })
      expect((await st.readUsage(now)).find(l => l.promptTokens === 9).time).toMatch(/Z$/)
    }
    const mine = (await st.readUsage(now)).find(l => l.promptTokens === 7)
    expect(mine.time).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    expect(mine).toMatchObject({ kind: 'turn', toolCalls: 0 })
  })

  it('usage: refuses bad lines and bad months', async () => {
    const st = make()
    await expect(st.appendUsage({ model: 'x', promptTokens: -1, completionTokens: 0, cost: null })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(st.appendUsage({ model: 'x', promptTokens: 1, completionTokens: 0, cost: null, text: 'mail' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(st.readUsage('2026-13')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(st.readUsage('2026-1')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  const chatDoc = (o = {}) => ({ title: 'What did Northwind bill me?', model: 'meta/muse-ember', turns: 1, text: 'What did Northwind bill me?\n\nTwo invoices from Müller GmbH.', data: { messages: [{ role: 'user', content: 'Hi' }], log: [] }, ...o })

  it('chats: write, info, read back, list newest first', async () => {
    const st = make()
    expect(await st.listChats()).toEqual([])
    expect(await st.chatInfo('c1')).toBe(null)
    expect(await st.readChat('c1')).toBe(null)
    const a = await st.writeChat('c1', chatDoc())
    expect(a).toMatchObject({ id: 'c1', title: 'What did Northwind bill me?', titleAuto: false, turns: 1, model: 'meta/muse-ember' })
    expect(a.size).toBeGreaterThan(0)
    expect(a.createdAt).toBe(a.updatedAt)
    const b = await st.writeChat('c2', chatDoc({ title: 'Second' }))
    expect((await st.listChats()).map(c => c.id)).toEqual(['c2', 'c1'])
    expect(await st.chatInfo('c2')).toEqual(b)
    expect((await st.readChat('c1')).data).toEqual(chatDoc().data)
    // A later write keeps createdAt and moves updatedAt on.
    const a2 = await st.writeChat('c1', chatDoc({ turns: 2 }))
    expect(a2.createdAt).toBe(a.createdAt)
    expect(a2.updatedAt > a.updatedAt).toBe(true)
    expect((await st.listChats()).map(c => c.id)).toEqual(['c1', 'c2'])
  })

  it('chats: a title set by setChatTitle is kept by later writes', async () => {
    const st = make()
    expect(await st.setChatTitle('c1', 'x')).toBe(null)
    await st.writeChat('c1', chatDoc())
    expect(await st.setChatTitle('c1', '  "Northwind   invoices"\n')).toMatchObject({ title: 'Northwind invoices', titleAuto: true })
    expect(await st.writeChat('c1', chatDoc({ title: 'Other' }))).toMatchObject({ title: 'Northwind invoices', titleAuto: true })
    await expect(st.setChatTitle('c1', '   ')).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'title' })
    // Long titles are cut at a word.
    const long = await st.writeChat('c2', chatDoc({ title: 'word '.repeat(60) }))
    expect(long.title.length).toBeLessThanOrEqual(120)
    expect(long.title.endsWith('…')).toBe(true)
  })

  it('chats: search every word in the title or the text, case and accents ignored', async () => {
    const st = make()
    await st.writeChat('c1', chatDoc())
    await st.writeChat('c2', chatDoc({ title: 'Trip to Tbilisi', text: 'Book the train on Friday.' }))
    const ids = async q => (await st.searchChats(q)).map(c => c.id)
    expect(await ids('northwind')).toEqual(['c1'])
    expect(await ids('MULLER invoices')).toEqual(['c1'])
    expect(await ids('tbilisi')).toEqual(['c2'])
    expect(await ids('train northwind')).toEqual([])
    expect(await ids('"from müller"')).toEqual(['c1'])
    expect(await ids('"müller from"')).toEqual([])
    expect(await ids('')).toEqual(['c2', 'c1'])
    expect((await st.searchChats('friday'))[0].snippet).toBe('Book the train on Friday.')
    expect((await st.searchChats('tbilisi'))[0].snippet).toBe('Book the train on Friday.')
    expect(await st.searchChats('e', { limit: 1 })).toHaveLength(1)
  })

  it('chats: remove one, remove all', async () => {
    const st = make()
    await st.writeChat('c1', chatDoc())
    await st.writeChat('c2', chatDoc())
    await st.writeChat('c3', chatDoc())
    expect(await st.removeChat('c1')).toBe(true)
    expect(await st.removeChat('c1')).toBe(false)
    expect(await st.readChat('c1')).toBe(null)
    expect(await st.removeAllChats()).toBe(2)
    expect(await st.listChats()).toEqual([])
  })

  it('chats: ids are file-name safe; caps in bytes', async () => {
    const st = make()
    for (const id of ['', '../x', 'a/b', 'a.b', '.x', 'x'.repeat(129)]) {
      await expect(st.writeChat(id, chatDoc())).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'id' })
      await expect(st.readChat(id)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(st.removeChat(id)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }
    await expect(st.writeChat('big', chatDoc({ text: 'x'.repeat(MAX_CHAT_BYTES) }))).rejects.toMatchObject({ code: 'TOO_LARGE' })
    expect(await st.chatInfo('big')).toBe(null)
  })
})

describe('AiStore files (core)', () => {
  it('saved chats: chats/<id>.json, .meta.json and .txt, plain text, 0600', async () => {
    const st = real()
    await st.writeChat('c-1_A', { title: 'Hi', model: 'm', turns: 1, text: 'Hello Northwind', data: { messages: [{ role: 'user', content: 'Hello Northwind' }] } })
    const dir = join(aiDir(dataDir, USER), 'chats')
    expect(mode(dir)).toBe(0o700)
    expect(readdirSync(dir).sort()).toEqual(['c-1_A.json', 'c-1_A.meta.json', 'c-1_A.txt'])
    for (const f of readdirSync(dir)) expect(mode(join(dir, f)), f).toBe(0o600)
    // Not encrypted (user decision): the text can be read and grepped.
    expect(readFileSync(join(dir, 'c-1_A.json'), 'utf8')).toContain('Hello Northwind')
    expect(readFileSync(join(dir, 'c-1_A.txt'), 'utf8')).toBe('Hello Northwind')
    expect(JSON.parse(readFileSync(join(dir, 'c-1_A.meta.json'), 'utf8'))).toMatchObject({ id: 'c-1_A', title: 'Hi' })
  })

  it('saved chats: a broken or stray file is skipped, a title write never loses a turn', async () => {
    const st = real()
    await st.writeChat('c1', { title: 'One', model: 'm', turns: 1, text: 'a', data: {} })
    const dir = join(aiDir(dataDir, USER), 'chats')
    writeFileSync(join(dir, 'c2.meta.json'), '{ broken')
    writeFileSync(join(dir, 'notes.txt'), 'x')
    writeFileSync(join(dir, 'c1.json.abc.tmp'), 'x')
    expect((await st.listChats()).map(c => c.id)).toEqual(['c1'])
    // A title and a save at the same time: both land.
    await Promise.all([
      st.writeChat('c1', { title: 'One', model: 'm', turns: 2, text: 'a b', data: { n: 2 } }),
      st.setChatTitle('c1', 'Named')
    ])
    expect(await st.chatInfo('c1')).toMatchObject({ title: 'Named', titleAuto: true, turns: 2 })
    expect((await st.readChat('c1')).data).toEqual({ n: 2 })
  })

  it('lays out users/<address>/ai with 0700 dirs and 0600 files', async () => {
    const st = real()
    await st.setKey(KEY)
    await st.write('user', null, 'm')
    await st.write('address', 'ann@example.com', 'a')
    await st.appendUsage({ model: 'meta/muse-ember', promptTokens: 1, completionTokens: 1, cost: null })
    const dir = aiDir(dataDir, USER)
    expect(dir).toBe(join(dataDir, 'users', 'joe@example.com', 'ai'))
    expect(readdirSync(dir).sort()).toEqual(['contacts', 'key.enc', 'memory.md', 'usage.jsonl'])
    expect(mode(dir)).toBe(0o700)
    expect(mode(join(dir, 'contacts'))).toBe(0o700)
    for (const f of ['key.enc', 'memory.md', 'usage.jsonl', 'contacts/ann@example.com.md']) expect(mode(join(dir, f)), f).toBe(0o600)
    expect(hasAiKey(dataDir, 'joe@example.com')).toBe(true)
    expect(hasAiKey(dataDir, 'ann@example.com')).toBe(false)
  })

  it('key.enc holds {v, iv, tag, data} and never the key', async () => {
    await real().setKey(KEY)
    const raw = readFileSync(join(aiDir(dataDir, USER), KEY_FILE), 'utf8')
    expect(raw).not.toContain(KEY)
    expect(raw).not.toContain('cdef')
    const box = JSON.parse(raw)
    expect(Object.keys(box).sort()).toEqual(['data', 'iv', 'tag', 'v'])
    expect(box.v).toBe(1)
    expect(Buffer.from(box.iv, 'base64')).toHaveLength(12)
    expect(Buffer.from(box.tag, 'base64')).toHaveLength(16)
  })

  it('a new iv each save', async () => {
    const st = real()
    await st.setKey(KEY)
    const a = readFileSync(join(aiDir(dataDir, USER), KEY_FILE), 'utf8')
    await st.setKey(KEY)
    expect(readFileSync(join(aiDir(dataDir, USER), KEY_FILE), 'utf8')).not.toBe(a)
  })

  it('detects a changed file: getKey throws AI_KEY_INVALID, keyInfo still says set', async () => {
    const st = real()
    await st.setKey(KEY)
    const path = join(aiDir(dataDir, USER), KEY_FILE)
    const box = JSON.parse(readFileSync(path, 'utf8'))
    const data = Buffer.from(box.data, 'base64')
    data[0] ^= 1
    writeFileSync(path, JSON.stringify({ ...box, data: data.toString('base64') }))
    await expect(st.getKey()).rejects.toMatchObject({ code: 'AI_KEY_INVALID' })
    expect(await st.keyInfo()).toMatchObject({ set: true, last4: null })
    const realTag = Buffer.from(box.tag, 'base64')
    const truncated = [4, 8, 12, 15].map(n => ({ ...box, tag: realTag.subarray(0, n).toString('base64') }))
    for (const changed of [{ ...box, tag: Buffer.alloc(16).toString('base64') }, { ...box, v: 2 }, { ...box, iv: 'AAAA' }, ...truncated, {}, 'not json']) {
      writeFileSync(path, typeof changed === 'string' ? changed : JSON.stringify(changed))
      await expect(st.getKey()).rejects.toMatchObject({ code: 'AI_KEY_INVALID' })
    }
    await st.setKey(KEY) // Replace works again.
    expect(await st.getKey()).toBe(KEY)
  })

  it('a key file copied to another user does not open', async () => {
    await real().setKey(KEY)
    const ann = real('ann@example.com')
    mkdirSync(aiDir(dataDir, 'ann@example.com'), { recursive: true })
    writeFileSync(join(aiDir(dataDir, 'ann@example.com'), KEY_FILE), readFileSync(join(aiDir(dataDir, USER), KEY_FILE)))
    await expect(ann.getKey()).rejects.toMatchObject({ code: 'AI_KEY_INVALID' })
  })

  it('another server secret cannot read the key', async () => {
    await real().setKey(KEY)
    writeFileSync(secretFile, randomBytes(32))
    resetAiSecret()
    await expect(real().getKey()).rejects.toMatchObject({ code: 'AI_KEY_INVALID' })
  })

  it('the key survives a new store (a restart) with the same secret', async () => {
    await real().setKey(KEY)
    resetAiSecret()
    expect(await real().getKey()).toBe(KEY)
  })

  it('encrypt and decrypt round-trip, any unicode', () => {
    const k = deriveKey(randomBytes(32))
    const box = encryptKey('ключ-🔑-key', k, 'a@b.co')
    expect(decryptKey(box, k, 'A@B.co')).toBe('ключ-🔑-key')
    expect(() => decryptKey(box, deriveKey(randomBytes(32)), 'a@b.co')).toThrow()
    expect(() => decryptKey(box, k, 'c@b.co')).toThrow()
  })

  it('reads memory written by hand, and skips stray files in list', async () => {
    const dir = aiDir(dataDir, USER)
    mkdirSync(join(dir, 'domains'), { recursive: true })
    writeFileSync(join(dir, 'domains', 'example.com.md'), 'by hand')
    writeFileSync(join(dir, 'domains', 'Upper.com.md'), 'bad name')
    writeFileSync(join(dir, 'domains', 'example.com.md.abc.tmp'), 'temp')
    writeFileSync(join(dir, 'domains', 'notes.txt'), 'other')
    const st = real()
    expect((await st.read('domain', 'example.com')).text).toBe('by hand')
    expect((await st.list()).filter(f => f.scope === 'domain').map(f => f.key)).toEqual(['example.com'])
  })

  it('writes atomically: a failed write leaves the old file and no temp file', async () => {
    const st = real()
    await st.write('user', null, 'old')
    const dir = aiDir(dataDir, USER)
    chmodSync(dir, 0o500)
    try {
      await expect(st.write('user', null, 'new')).rejects.toMatchObject({ code: 'INTERNAL' })
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(readFileSync(join(dir, 'memory.md'), 'utf8')).toBe('old')
    expect(readdirSync(dir).filter(f => f.endsWith('.tmp'))).toEqual([])
  })

  it('writeAtomic replaces the whole file through a rename', async () => {
    const path = join(tmp.dir, 'x', 'f.md')
    await writeAtomic(path, 'a'.repeat(1000))
    await writeAtomic(path, 'b')
    expect(readFileSync(path, 'utf8')).toBe('b')
    expect(readdirSync(join(tmp.dir, 'x'))).toEqual(['f.md'])
  })

  it('concurrent writes leave one whole version', async () => {
    const st = real()
    const texts = Array.from({ length: 20 }, (_, i) => String(i).repeat(1000))
    await Promise.all(texts.map(t => st.write('user', null, t)))
    expect(texts).toContain((await st.read('user')).text)
    expect(readdirSync(aiDir(dataDir, USER)).filter(f => f.endsWith('.tmp'))).toEqual([])
  })

  it('readUsage skips damaged lines', async () => {
    const st = real()
    await st.appendUsage({ time: '2026-11-01T00:00:00Z', model: 'meta/muse-ember', promptTokens: 1, completionTokens: 1, cost: null })
    const path = join(aiDir(dataDir, USER), 'usage.jsonl')
    writeFileSync(path, readFileSync(path, 'utf8') + 'garbage\n{"time":"x"}\n\n', { flag: 'w' })
    await st.appendUsage({ time: '2026-11-02T00:00:00Z', model: 'meta/muse-ember', promptTokens: 2, completionTokens: 1, cost: null })
    expect((await st.readUsage('2026-11')).map(l => l.promptTokens)).toEqual([1, 2])
  })

  it('a bad user is refused', () => {
    expect(() => createAiStore({ dataDir, user: '../x', secretKey: () => null })).toThrow()
  })
})

describe('server secret', () => {
  it('derives the same key from the same secret, another from another', () => {
    const a = aiSecretKey(config())
    expect(a).toHaveLength(32)
    expect(aiSecretKey(config())).toBe(a)
    resetAiSecret()
    expect(aiSecretKey(config()).equals(a)).toBe(true)
    expect(a.equals(readFileSync(secretFile))).toBe(false) // derived, not the secret itself
  })

  it('real backend: a missing or short secret means AI cannot store keys', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const missing = config({ aiSecretFile: join(tmp.dir, 'nope') })
    expect(() => aiSecretKey(missing)).toThrow(expect.objectContaining({ code: 'INTERNAL' }))
    await expect(real(USER, missing).setKey(KEY)).rejects.toMatchObject({ code: 'INTERNAL' })
    writeFileSync(join(tmp.dir, 'short'), randomBytes(16))
    expect(() => aiSecretKey(config({ aiSecretFile: join(tmp.dir, 'short') }))).toThrow(expect.objectContaining({ code: 'INTERNAL' }))
    expect(existsSync(join(dataDir, 'secret'))).toBe(false)
    // Logged without the secret's content.
    for (const call of err.mock.calls) expect(String(call[0])).not.toMatch(/[A-Za-z0-9+/]{40}/)
    err.mockRestore()
  })

  it('fake backend: makes a 0600 secret in the data dir once', async () => {
    const fake = config({ backend: 'fake', aiSecretFile: join(tmp.dir, 'nope') })
    const k = aiSecretKey(fake)
    const path = join(dataDir, 'secret')
    expect(statSync(path).size).toBe(32)
    expect(mode(path)).toBe(0o600)
    resetAiSecret()
    expect(aiSecretKey(fake).equals(k)).toBe(true)
    await real(USER, fake).setKey(KEY)
    resetAiSecret()
    expect(await real(USER, fake).getKey()).toBe(KEY)
  })

  it('fake backend still uses a configured secret that exists', () => {
    const k = aiSecretKey(config({ backend: 'fake' }))
    expect(existsSync(join(dataDir, 'secret'))).toBe(false)
    expect(k.equals(deriveKey(readFileSync(secretFile)))).toBe(true)
  })

  it('warns when the secret can be read by others', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    chmodSync(secretFile, 0o644)
    aiSecretKey(config())
    expect(err.mock.calls.some(c => /0600/.test(c[0]))).toBe(true)
    err.mockRestore()
  })
})
