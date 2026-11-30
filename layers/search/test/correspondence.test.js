// The correspondence view on the server: who parsing, exact matching,
// direction, merging by date across folders, the limit and the cache.
import { describe, it, expect } from 'vitest'
import { parseWho, matcher, createCorrespondence, ownAddresses, CACHE_MS } from '../server/utils/correspondence.js'

const folder = (path, extra = {}) => ({ path, name: path.split('.').pop(), parent: null, level: 0, role: null, total: 1, unseen: 0, subscribed: true, noSelect: false, ...extra })
const flags = { seen: true, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }
const msg = (uid, date, from, to, cc = []) => ({
  uid, date, subject: `m${uid}`, size: 1, flags, depth: 0,
  from: [{ name: '', address: from }], to: to.map(address => ({ name: '', address })), cc: cc.map(address => ({ name: '', address }))
})

function fakeStore(byFolder) {
  const searched = []
  return {
    searched,
    async listFolders() {
      return { delimiter: '.', folders: [folder('INBOX', { role: 'inbox' }), folder('INBOX.Sent', { parent: 'INBOX', level: 1, role: 'sent' }), folder('INBOX.Old', { parent: 'INBOX', level: 1 })] }
    },
    // A substring search over From, To and Cc, as IMAP does.
    async search(path, { q, where }) {
      searched.push([path, q, where])
      const list = byFolder[path] || []
      const hit = m => [...m.from, ...m.to, ...m.cc].some(a => a.address.toLowerCase().includes(q))
      return { uidValidity: 1, uids: list.filter(hit).sort((a, b) => (a.date < b.date ? 1 : -1)).map(m => m.uid) }
    },
    async summaries(path, uids) {
      const list = byFolder[path] || []
      return { uidValidity: 1, messages: uids.map(u => list.find(m => m.uid === u)).filter(Boolean) }
    }
  }
}

describe('parseWho', () => {
  it('reads an address, @domain or a domain', () => {
    expect(parseWho(' Ann <ANN@Example.com> ')).toEqual({ kind: 'address', value: 'ann@example.com' })
    expect(parseWho('mailto:ann@example.com')).toEqual({ kind: 'address', value: 'ann@example.com' })
    expect(parseWho('@Example.COM')).toEqual({ kind: 'domain', value: 'example.com' })
    expect(parseWho('example.com')).toEqual({ kind: 'domain', value: 'example.com' })
    for (const bad of ['', 'ann', 'ann@', '@', 'a b@example.com', 'example', '@-x.com']) {
      expect(() => parseWho(bad), bad).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'who' }))
    }
  })

  it('matches the domain exactly, not a longer one', () => {
    const is = matcher(parseWho('@example.com'))
    expect(is({ address: 'Ann@EXAMPLE.com' })).toBe(true)
    expect(is({ address: 'ann@example.com.evil' })).toBe(false)
    expect(is({ address: 'ann@mail.example.com' })).toBe(false)
    expect(matcher(parseWho('ann@example.com'))({ address: 'joann@example.com' })).toBe(false)
  })
})

describe('correspondence', () => {
  const mail = {
    INBOX: [
      msg(1, '2026-11-01T10:00:00.000Z', 'ann@example.com', ['me@example.org']),
      msg(2, '2026-11-05T10:00:00.000Z', 'bo@other.example', ['me@example.org'], ['ann@example.com']),
      msg(3, '2026-11-06T10:00:00.000Z', 'joann@example.com', ['me@example.org']),
      msg(4, '2026-11-07T10:00:00.000Z', 'x@example.com.evil', ['me@example.org'])
    ],
    'INBOX.Sent': [
      msg(1, '2026-11-02T10:00:00.000Z', 'me@example.org', ['ann@example.com']),
      msg(2, '2026-11-08T10:00:00.000Z', 'me@example.org', ['cy@example.com'])
    ]
  }

  it('knows the user own addresses, wildcards included', () => {
    const mine = ownAddresses('me@example.org', ['Sales@Shop.example', '*@team.example'])
    for (const a of ['me@example.org', 'sales@shop.example', 'anyone@team.example']) expect(mine({ address: a }), a).toBe(true)
    for (const a of ['you@example.org', 'x@sub.team.example', '']) expect(mine({ address: a }), a).toBe(false)
  })

  it('merges sent and received from every folder, newest first, with the direction', async () => {
    const store = fakeStore(mail)
    const r = await createCorrespondence().run(store, 's1', { who: 'Ann@example.com', page: 1, size: 50 }, ownAddresses('me@example.org'))
    expect(r.who).toBe('ann@example.com')
    expect(store.searched.map(x => x[2])).toEqual(['people', 'people', 'people'])
    // joann@ matched the IMAP substring search but is left out. Bo's mail
    // with Ann in Cc came in; only mail from me went out.
    expect(r.messages.map(m => [m.folder, m.uid, m.incoming])).toEqual([
      ['INBOX', 2, true], ['INBOX.Sent', 1, false], ['INBOX', 1, true]
    ])
    expect(r.total).toBe(3)
    expect(r.limited).toBe(false)
  })

  it('a domain matches every address there and no longer domain', async () => {
    const r = await createCorrespondence().run(fakeStore(mail), 's1', { who: 'example.com', page: 1, size: 50 })
    expect(r.who).toBe('@example.com')
    expect(r.messages.map(m => `${m.folder}/${m.uid}`)).toEqual(['INBOX.Sent/2', 'INBOX/3', 'INBOX/2', 'INBOX.Sent/1', 'INBOX/1'])
  })

  it('pages from the kept rows and searches again after a minute', async () => {
    let t = 0
    const store = fakeStore(mail)
    const c = createCorrespondence({ now: () => t })
    const p2 = await c.run(store, 's1', { who: '@example.com', page: 2, size: 2 })
    expect(p2.messages.map(m => `${m.folder}/${m.uid}`)).toEqual(['INBOX/2', 'INBOX.Sent/1'])
    const n = store.searched.length
    await c.run(store, 's1', { who: 'EXAMPLE.com', page: 3, size: 2 })
    expect(store.searched.length).toBe(n)
    t += CACHE_MS
    await c.run(store, 's1', { who: '@example.com', page: 1, size: 2 })
    expect(store.searched.length).toBe(n * 2)
  })

  it('lists folders that fail and refuses a bad who', async () => {
    const store = fakeStore(mail)
    store.search = async path => { if (path === 'INBOX.Old') throw new Error('NO'); return { uidValidity: 1, uids: [] } }
    const r = await createCorrespondence().run(store, 's1', { who: 'ann@example.com', page: 1, size: 50 })
    expect(r.failed).toEqual(['INBOX.Old'])
    await expect(createCorrespondence().run(store, 's1', { who: 'nobody', page: 1, size: 50 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})
