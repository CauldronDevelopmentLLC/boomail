import { describe, it, expect, beforeEach } from 'vitest'
import * as s from '#shared/schema.js'
import { MAIL_STORE, testMessage } from '#shared/adapters.js'
import { summary } from '#shared/api/mail.js'
import { createFakeWorld, createMailStore, deliver } from '../index.js'

const text = b => new TextDecoder().decode(b)
const valid = (schema, v) => expect(s.check(schema, v).errors).toEqual([])
const opts = { sort: 'date', dir: 'desc', page: 1, size: 500, thread: false }

let world, joe
beforeEach(async () => {
  world = createFakeWorld()
  joe = await createMailStore({ user: 'jo@example.com', password: 'boo', config: { world } })
})

const row = async (folder, subject) => (await joe.listMessages(folder, opts)).messages.find(m => m.subject.includes(subject))

describe('login', () => {
  it('rejects a wrong password or unknown user', async () => {
    await expect(createMailStore({ user: 'jo@example.com', password: 'nope', config: { world } })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    await expect(createMailStore({ user: 'nobody@example.com', password: 'x', config: { world } })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
  })

  it('takes the login in any case and shares state between connections', async () => {
    const again = await createMailStore({ user: 'JO@example.com', password: 'boo', config: { world } })
    await joe.createFolder('Shared')
    expect((await again.listFolders({})).folders.map(f => f.path)).toContain('Shared')
  })

  it('fails after close', async () => {
    await joe.close()
    await joe.close()
    await expect(joe.status('INBOX')).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })
})

describe('fixtures', () => {
  it('loads three users and 40+ messages', async () => {
    let n = 0
    for (const [user, password] of [['test@example.com', 'test'], ['ann@example.com', 'ann'], ['jo@example.com', 'boo']]) {
      const st = await createMailStore({ user, password, config: { world } })
      for (const f of (await st.listFolders({})).folders) n += f.total
    }
    expect(n).toBeGreaterThanOrEqual(40)
  })

  it('lists folders in display order with roles, groups and sizes', async () => {
    const r = await joe.listFolders({ sizes: true })
    valid(MAIL_STORE.methods.listFolders.returns, r)
    expect(r.delimiter).toBe('.')
    expect(r.folders.map(f => f.path)).toEqual([
      'INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash', 'Spam',
      'Biz', 'Lists', 'Lists.FSB', 'Lists.IEEE', 'Projects'
    ])
    const by = Object.fromEntries(r.folders.map(f => [f.path, f]))
    expect(by.INBOX).toMatchObject({ role: 'inbox', parent: null, level: 0, name: 'INBOX' })
    expect(by['INBOX.Sent']).toMatchObject({ role: 'sent', parent: 'INBOX', level: 1, name: 'Sent' })
    expect(by.Spam.role).toBe('spam')
    expect(by.Lists).toMatchObject({ noSelect: true, total: 0, role: null })
    expect(by['Lists.FSB']).toMatchObject({ parent: 'Lists', level: 1, total: 4, unseen: 2 })
    expect(by.INBOX.size).toBeGreaterThan(5000)
    expect((await joe.listFolders({})).folders[0].size).toBeUndefined()
    await expect(joe.status('Lists')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('finds roles on root-level folders and keeps unsubscribed ones', async () => {
    const ann = await createMailStore({ user: 'ann@example.com', password: 'ann', config: { world } })
    const r = await ann.listFolders({})
    expect(r.folders.map(f => [f.path, f.role])).toEqual([
      ['INBOX', 'inbox'], ['Drafts', 'drafts'], ['Sent', 'sent'], ['Trash', 'trash'], ['Archive', 'archive'], ['Old', null]
    ])
    expect(r.folders.find(f => f.path === 'Old').subscribed).toBe(false)
  })

  it('decodes odd charsets and encoded words', async () => {
    const r = await joe.listMessages('INBOX', opts)
    for (const m of r.messages) valid(summary, m)
    const subjects = r.messages.map(m => m.subject)
    expect(subjects).toContain('“Smart quotes” – and € prices')
    expect(subjects).toContain('Příliš žluťoučký kůň')
    expect(subjects).toContain('Grüße aus München 🍺— 日本語の件名')
    expect(subjects).toContain('Señal débil — no date header')
    const cp = await row('INBOX', 'Smart quotes')
    expect(cp.from[0]).toEqual({ name: 'Renée O’Brien', address: 'renee@example.com' })
    expect((await row('INBOX', 'Příliš')).from[0].name).toBe('Jiří Dvořák')
    const utf = await row('INBOX', 'München')
    expect(utf.to).toEqual([{ name: '山田 太郎', address: 'taro@example.jp' }, { name: 'Jo Example', address: 'jo@example.com' }])
  })

  it('parses quoted names, comments and groups', async () => {
    const m = await row('INBOX', 'Kickoff notes')
    expect(m.from).toEqual([{ name: 'Example, Ann', address: 'ann@example.com' }])
    expect(m.to[1]).toEqual({ name: "O'Neil, Pat", address: 'pat@example.com' })
    expect(m.cc).toEqual([{ name: 'Leo Example', address: 'leo@example.com' }])
    const nd = await row('INBOX', 'no date header')
    expect(nd.to).toEqual([])
    expect(nd.date).toBe('2026-10-16T12:00:00.000Z') // from Received
  })

  it('marks multipart/mixed messages as having attachments', async () => {
    expect((await row('INBOX', 'Invoice and logs')).attachment).toBe(true)
    expect((await row('INBOX', 'Recipe: chili')).attachment).toBe(false) // multipart/alternative
    expect((await row('INBOX', 'Photo from the garden')).attachment).toBe(false) // multipart/related
    const all = (await joe.listMessages('INBOX', opts)).messages
    expect(all.filter(m => m.attachment).length).toBe(2)
    const s = await joe.summaries('INBOX', [(await row('INBOX', 'Invoice and logs')).uid])
    expect(s.messages[0].attachment).toBe(true)
  })

  it('keeps fixture flags', async () => {
    expect((await row('INBOX', 'disk 92%')).flags).toMatchObject({ flagged: true, seen: false })
    expect((await row('INBOX.Drafts', 'chili')).flags).toMatchObject({ draft: true, seen: true })
  })
})

describe('sort and thread', () => {
  it('sorts by every field', async () => {
    const list = async (sort, dir) => (await joe.listMessages('INBOX', { ...opts, sort, dir })).messages
    const dates = (await list('date', 'asc')).map(m => m.date)
    expect([...dates].sort()).toEqual(dates)
    const sizes = (await list('size', 'desc')).map(m => m.size)
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes)
    const from = (await list('from', 'asc')).map(m => (m.from[0]?.name || m.from[0]?.address || '').toLowerCase())
    expect([...from].sort()).toEqual(from)
    for (const f of ['arrival', 'to', 'cc', 'subject']) expect((await list(f, 'asc')).length).toBe(20)
  })

  it('ignores Re:, Fwd: and [list] tags in subject sort', async () => {
    const r = (await joe.listMessages('Lists.FSB', { ...opts, sort: 'subject', dir: 'asc' })).messages.map(m => m.subject)
    expect(r).toEqual(['[FSB] Build farm is down', '[FSB] Re: Build farm is down', '[FSB] Call for talks', '[FSB] Meeting moved to Thursday'])
  })

  it('threads by references when the parent is in another folder', async () => {
    const r = (await joe.listMessages('INBOX', { ...opts, thread: true })).messages
    const thread = r.filter(m => m.subject.includes('Server migration'))
    // thread-1 is the root; thread-2 (in Sent) is missing, so 3 and 5 hang off 1; 4 is a reply to 3.
    expect(thread.map(m => [m.from[0].address, m.depth])).toEqual([
      ['sid@example.com', 0], ['sid@example.com', 1], ['dan@example.com', 2], ['sid@example.com', 1]
    ])
    const at = r.indexOf(thread[0])
    expect(r.slice(at, at + 4)).toEqual(thread)
    expect(r.filter(m => m.depth === 0).length).toBe(17)
  })

  it('pages', async () => {
    const p = await joe.listMessages('INBOX', { ...opts, size: 7, page: 3 })
    expect(p.total).toBe(20)
    expect(p.messages.length).toBe(6)
    expect((await joe.listMessages('INBOX', { ...opts, size: 7, page: 9 })).messages).toEqual([])
  })

  it('takes the API query as options and rejects bad ones', async () => {
    expect((await joe.listMessages('INBOX', { folder: 'INBOX', sort: 'size' })).total).toBe(20)
    await expect(joe.listMessages('INBOX', { sort: 'colour' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(joe.listMessages('Nope', opts)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('fetch', () => {
  it('fetches a cid image part', async () => {
    const { uid } = await row('INBOX', 'garden')
    const p = await joe.fetchPart('INBOX', uid, '2')
    expect(text(p.headers)).toContain('Content-ID: <tomato-1@example.org>')
    expect(Buffer.from(text(p.body), 'base64').subarray(1, 4).toString()).toBe('PNG')
    expect(text((await joe.fetchPart('INBOX', uid, '1')).body)).toContain('cid:tomato-1@example.org')
    await expect(joe.fetchPart('INBOX', uid, '3')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(joe.fetchPart('INBOX', uid, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('walks into a forwarded message/rfc822', async () => {
    const { uid } = await row('INBOX', 'Fwd: Domain renewal')
    expect(text((await joe.fetchPart('INBOX', uid, '2')).body)).toContain('Subject: Domain renewal')
    expect(text((await joe.fetchPart('INBOX', uid, '2.1')).body).trim()).toBe('example.net expires in 30 days.')
    const csv = await joe.fetchPart('INBOX', uid, '2.2')
    expect(text(csv.headers)).toContain('domains.csv')
    expect(text(csv.body)).toContain('example.net,2026-11-13')
  })

  it('gives part 1 of a single-part message as its body', async () => {
    const { uid } = await row('INBOX', 'Lunch')
    expect(text((await joe.fetchPart('INBOX', uid, '1')).body)).toMatch(/^Hi Joe,/)
  })

  it('returns copies, so callers cannot change the store', async () => {
    const { uid } = await row('INBOX', 'Lunch')
    const a = await joe.fetchSource('INBOX', uid)
    a.fill(0)
    expect(text(await joe.fetchSource('INBOX', uid))).toContain('Lunch')
  })
})

describe('search', () => {
  const find = async (q, where, folder = 'INBOX') => {
    const r = await joe.search(folder, { q, where })
    const all = (await joe.listMessages(folder, opts)).messages
    return r.uids.map(u => all.find(m => m.uid === u).subject)
  }

  it('searches each field, case-insensitive', async () => {
    expect(await find('DAN@example.com', 'from')).toEqual(['Fwd: Domain renewal', 'Re: Server migration plan', 'Lunch on Friday?'])
    expect(await find('quotes@jo.', 'to')).toEqual(['Your quote #5521'])
    expect(await find('leo example', 'cc')).toEqual(['Re: Re: Fwd: [proj] Kickoff notes'])
    expect(await find('migration', 'subject')).toHaveLength(4)
  })

  it('searches decoded bodies in any charset, and HTML text', async () => {
    expect(await find('ďábelské', 'body')).toEqual(['Příliš žluťoučký kůň'])
    expect(await find('that’s 20% off', 'body')).toEqual(['“Smart quotes” – and € prices'])
    expect(await find('こんにちは', 'body')).toHaveLength(1)
    expect(await find('cumin, lots', 'body')).toEqual(['Recipe: chili'])
    expect(await find('expires in 30 days', 'body')).toEqual(['Fwd: Domain renewal'])
    expect(await find('café', 'body')).toHaveLength(2) // cp1252 and the unknown charset fallback
    expect(await find('backup started', 'body')).toEqual([]) // attachments are not body text
  })

  it('searches all fields and rejects unknown ones', async () => {
    expect(await find('acme', 'all')).toEqual(['Your quote #5521'])
    await expect(joe.search('INBOX', { q: 'x', where: 'bcc' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})

describe('changes', () => {
  it('moves, copies and deletes to Trash, keeping flags', async () => {
    const { uid } = await row('INBOX', 'Lunch')
    const c = await joe.copyMessages('INBOX', [uid, 99999], 'Projects')
    expect(c.uids).toHaveLength(1)
    expect((await joe.fetchMessage('Projects', c.uids[0])).flags).toEqual(['seen'])
    const mv = await joe.moveMessages('INBOX', [uid], 'Biz')
    expect((await joe.status('INBOX')).total).toBe(19)
    await joe.deleteMessages('Biz', mv.uids)
    expect((await joe.status('INBOX.Trash')).total).toBe(2)
    await expect(joe.moveMessages('INBOX', [1], 'Lists')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('renames a folder with its children and keeps uidValidity', async () => {
    const before = await joe.status('Lists.FSB')
    await joe.renameFolder('Lists', 'Mailing')
    const paths = (await joe.listFolders({})).folders.map(f => f.path)
    expect(paths).toEqual(expect.arrayContaining(['Mailing', 'Mailing.FSB', 'Mailing.IEEE']))
    expect(paths).not.toContain('Lists.FSB')
    expect((await joe.status('Mailing.FSB')).uidValidity).toBe(before.uidValidity)
    await expect(joe.renameFolder('Mailing', 'Projects')).rejects.toMatchObject({ code: 'FOLDER_EXISTS' })
    await expect(joe.renameFolder('Mailing', 'Mailing.Sub')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(joe.renameFolder('Nope', 'X')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('creates parents, refuses bad names and protects INBOX', async () => {
    await joe.createFolder('A.B.C')
    const f = (await joe.listFolders({})).folders.filter(x => x.path.startsWith('A'))
    expect(f.map(x => [x.path, x.level])).toEqual([['A', 0], ['A.B', 1], ['A.B.C', 2]])
    await expect(joe.createFolder('A..B')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(joe.createFolder('Star*')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(joe.deleteFolder('INBOX')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await joe.deleteFolder('A')
    expect((await joe.listFolders({})).folders.some(x => x.path.startsWith('A'))).toBe(false)
  })

  it('refuses a too large append and unknown flags', async () => {
    const small = createFakeWorld({ config: { ...world.config, maxMessageSize: 100 } })
    const st = await createMailStore({ user: 'test@example.com', password: 'test', config: { world: small } })
    await expect(st.appendMessage('INBOX', testMessage({ body: 'x'.repeat(200) }))).rejects.toMatchObject({ code: 'TOO_LARGE' })
    await expect(joe.setFlags('INBOX', [1], { add: ['important'] })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})

describe('watch', () => {
  const next = (events, n) => new Promise((resolve, reject) => {
    const end = Date.now() + 1000
    const tick = () => events.length >= n ? resolve(events) : Date.now() > end ? reject(new Error('no event')) : setTimeout(tick, 5)
    tick()
  })

  it('reports new mail, flag changes and expunges for one folder', async () => {
    const events = []
    const w = await joe.watch('INBOX', e => events.push(e))
    const other = []
    const w2 = await joe.watch('Spam', e => other.push(e))
    const { uid } = deliver(world, 'jo@example.com', testMessage({ subject: 'New one' }))
    await joe.setFlags('INBOX', [uid], { add: ['seen'] })
    await joe.deleteMessages('INBOX', [uid])
    await next(events, 3)
    expect(events).toEqual([
      { type: 'new', folder: 'INBOX', uids: [uid] },
      { type: 'flags', folder: 'INBOX', uids: [uid] },
      { type: 'expunged', folder: 'INBOX', uids: [uid] }
    ])
    expect(other).toEqual([])
    await w.stop()
    await w2.stop()
    deliver(world, 'jo@example.com', testMessage({ subject: 'Unseen' }))
    await new Promise(r => setTimeout(r, 20))
    expect(events).toHaveLength(3)
  })

  it('stops every watch on close', async () => {
    const events = []
    await joe.watch('INBOX', e => events.push(e))
    await joe.close()
    deliver(world, 'jo@example.com', testMessage())
    await new Promise(r => setTimeout(r, 20))
    expect(events).toEqual([])
  })

  it('does not deliver to unknown users or folders', () => {
    expect(() => deliver(world, 'nobody@example.com', testMessage())).toThrow(/not found/)
    expect(() => deliver(world, 'jo@example.com', testMessage(), { folder: 'Lists' })).toThrow(/not found/)
  })
})

describe('summaries', () => {
  it('gives rows for uids in the order asked, skipping missing ones', async () => {
    const r = await joe.search('INBOX', { q: 'migration', where: 'subject' })
    const asked = [...r.uids].reverse()
    const out = await joe.summaries('INBOX', [...asked, 99999])
    valid(MAIL_STORE.methods.summaries.returns, out)
    expect(out.messages.map(m => m.uid)).toEqual(asked)
    expect(out.messages.every(m => m.depth === 0)).toBe(true)
    await expect(joe.summaries('Nope', [1])).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('expungeMessages', () => {
  it('deletes for good outside Trash and fires expunged', async () => {
    const { uid } = await row('INBOX.Drafts', 'chili')
    const trash = (await joe.status('INBOX.Trash')).total
    const events = []
    const w = await joe.watch('INBOX.Drafts', e => events.push(e))
    await joe.expungeMessages('INBOX.Drafts', [uid, 99999])
    expect((await joe.status('INBOX.Drafts')).total).toBe(0)
    expect((await joe.status('INBOX.Trash')).total).toBe(trash)
    await expect(joe.fetchMessage('INBOX.Drafts', uid)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await new Promise(r => setTimeout(r, 10))
    expect(events).toEqual([{ type: 'expunged', folder: 'INBOX.Drafts', uids: [uid] }])
    await joe.expungeMessages('INBOX.Drafts', [uid])
    await new Promise(r => setTimeout(r, 10))
    expect(events).toHaveLength(1) // nothing left to expunge, no event
    await w.stop()
    await expect(joe.expungeMessages('Nope', [1])).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(joe.expungeMessages('Lists', [1])).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
