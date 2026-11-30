// Safe senders: the script format (shared/safe-senders.js) and the service
// (lib/safe.js): saving from the Filters page, adding after a send, and the
// scan of Sent and its subfolders.
import { describe, it, expect } from 'vitest'
import {
  SAFE_SCRIPT, SAFE_VARIABLE, normalizeEntry, readSafe, generateSafe, emptySafe, addContacts, MAX_CONTACTS
} from '#shared/safe-senders.js'
import { ownAddresses } from '#shared/prefs/identities.js'
import { loadSafe, saveSafe, rememberSent, scanSent, queue } from '../lib/safe.js'
import { fakeSieve } from './sieve-fake.js'

const own = ownAddresses('me@example.org', ['*@team.example'])

describe('safe senders script', () => {
  it('normalises an address or a domain', () => {
    expect(normalizeEntry(' Ann <ANN@Example.com> ')).toBe('ann@example.com')
    expect(normalizeEntry('mailto:ann@example.com')).toBe('ann@example.com')
    expect(normalizeEntry('@Example.ORG')).toBe('@example.org')
    expect(normalizeEntry('example.org')).toBe('@example.org')
    for (const bad of ['', 'ann', 'ann@', '@', 'a b@example.com', 'example', 'ann@@example.com', '"x"@example.com']) expect(normalizeEntry(bad), bad).toBeNull()
  })

  it('writes the lists as Sieve tests and reads them back from the comment', () => {
    const doc = { ...emptySafe(), entries: ['ann@example.com', '@example.org'], contacts: ['bo@example.net', 'ann@example.com'], scanned: { 'INBOX.Sent': { uidValidity: 5, uid: 40 } } }
    const script = generateSafe(doc)
    expect(script).toContain('require ["variables", "include"];')
    expect(script).toContain(`global "${SAFE_VARIABLE}";`)
    // Each address once, entries first; domains apart.
    expect(script).toContain(`if address :all :is "from" ["ann@example.com", "bo@example.net"] { set "${SAFE_VARIABLE}" "1"; }`)
    expect(script).toContain(`if address :domain :is "from" ["example.org"] { set "${SAFE_VARIABLE}" "1"; }`)
    expect(script.split('\r\n').every(l => l.length < 200)).toBe(true)
    expect(readSafe(script)).toEqual({ v: 1, entries: doc.entries, contacts: doc.contacts, scanned: doc.scanned })
  })

  it('an empty list sets nothing, and a script without the comment reads as null', () => {
    const script = generateSafe(emptySafe())
    expect(script).not.toContain('if ')
    expect(readSafe(script)).toEqual(emptySafe())
    expect(readSafe('require "fileinto";\r\n')).toBeNull()
    expect(readSafe(null)).toBeNull()
  })

  it('adds new contacts once, never the user own addresses, newest kept', () => {
    let { doc, added } = addContacts(emptySafe(), ['Ann <ann@example.com>', 'ANN@example.com', 'me@example.org', 'x@team.example', 'nonsense'], own)
    expect(added).toBe(1)
    expect(doc.contacts).toEqual(['ann@example.com'])
    ;({ added } = addContacts(doc, ['ann@example.com'], own))
    expect(added).toBe(0)
    const many = Array.from({ length: MAX_CONTACTS + 5 }, (_, i) => `p${i}@example.com`)
    const big = addContacts(emptySafe(), many).doc
    expect(big.contacts).toHaveLength(MAX_CONTACTS)
    expect(big.contacts.at(-1)).toBe(`p${MAX_CONTACTS + 4}@example.com`)
  })
})

describe('safe senders service', () => {
  it('saves the page lists without making the script active, and keeps the contacts it may not add', async () => {
    const sieve = fakeSieve({ scripts: { boomail: 'x' }, active: 'boomail' })
    await rememberSent(sieve, 'me@example.org', ['bo@example.net', 'cy@example.net'], own)
    const r = await saveSafe(sieve, 'me@example.org', { entries: ['Example.org', 'Ann <ann@example.com>', '@example.org'], contacts: ['cy@example.net', 'new@example.net'] })
    expect(r).toEqual({ entries: ['@example.org', 'ann@example.com'], contacts: ['cy@example.net'] })
    expect(sieve.state.active).toBe('boomail')
    expect(await loadSafe(sieve)).toMatchObject(r)
    expect(sieve.store.has(SAFE_SCRIPT)).toBe(true)
  })

  it('refuses an entry that is not an address or a domain, naming it', async () => {
    const sieve = fakeSieve()
    await expect(saveSafe(sieve, 'me@example.org', { entries: ['ann@example.com', 'nope'], contacts: [] }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'entries[1]' })
    expect(sieve.state.puts).toBe(0)
  })

  it('runs one user jobs one after another', async () => {
    const order = []
    const slow = ms => new Promise(r => setTimeout(r, ms))
    await Promise.all([
      queue('u', async () => { await slow(20); order.push(1) }),
      queue('u', async () => { order.push(2) }),
      queue('u', async () => { throw new Error('x') }).catch(() => order.push('e')),
      queue('u', async () => { order.push(3) })
    ])
    expect(order).toEqual([1, 2, 'e', 3])
  })

  it('a send and a page save at once both land', async () => {
    const sieve = fakeSieve()
    await Promise.all([
      rememberSent(sieve, 'me@example.org', ['bo@example.net'], own),
      saveSafe(sieve, 'me@example.org', { entries: ['@example.org'], contacts: [] }),
      rememberSent(sieve, 'me@example.org', ['cy@example.net'], own)
    ])
    expect(await loadSafe(sieve)).toMatchObject({ entries: ['@example.org'], contacts: ['cy@example.net'] })
  })

  it('scans Sent and its subfolders once, then only new mail', async () => {
    const sieve = fakeSieve()
    const flags = { seen: true }
    const row = (uid, to, cc = []) => ({ uid, to: to.map(address => ({ name: '', address })), cc: cc.map(address => ({ name: '', address })), from: [], flags })
    const mail = {
      INBOX: [row(1, ['in@example.com'])],
      'INBOX.Sent': [row(1, ['ann@example.com']), row(2, ['bo@example.net'], ['me@example.org'])],
      'INBOX.Sent.2025': [row(7, ['cy@example.net'])]
    }
    let uidValidity = 9
    const searched = []
    const store = {
      listFolders: async () => ({
        delimiter: '.',
        folders: [
          { path: 'INBOX', parent: null, role: 'inbox', noSelect: false },
          { path: 'INBOX.Sent', parent: 'INBOX', role: 'sent', noSelect: false },
          { path: 'INBOX.Sent.2025', parent: 'INBOX.Sent', role: null, noSelect: false }
        ]
      }),
      search: async (folder, { q, where }) => {
        searched.push([folder, q, where])
        return { uidValidity, uids: mail[folder].map(m => m.uid).reverse() }
      },
      summaries: async (folder, uids) => ({ uidValidity, messages: mail[folder].filter(m => uids.includes(m.uid)) })
    }
    expect(await scanSent(store, sieve, 'me@example.org', own)).toEqual({ added: 3, folders: 2 })
    expect(searched.map(s => s[0])).toEqual(['INBOX.Sent', 'INBOX.Sent.2025'])
    expect(searched[0].slice(1)).toEqual(['@', 'people'])
    let doc = await loadSafe(sieve)
    expect(doc.contacts).toEqual(['ann@example.com', 'bo@example.net', 'cy@example.net'])
    expect(doc.scanned).toEqual({ 'INBOX.Sent': { uidValidity: 9, uid: 2 }, 'INBOX.Sent.2025': { uidValidity: 9, uid: 7 } })

    // Nothing new: no write.
    const puts = sieve.state.puts
    expect(await scanSent(store, sieve, 'me@example.org', own)).toEqual({ added: 0, folders: 2 })
    expect(sieve.state.puts).toBe(puts)

    // A new message, then a folder whose UIDVALIDITY changed is read again.
    mail['INBOX.Sent'].push(row(3, ['dee@example.net']))
    expect((await scanSent(store, sieve, 'me@example.org', own)).added).toBe(1)
    uidValidity = 10
    mail['INBOX.Sent.2025'] = [row(1, ['eve@example.net'])]
    expect((await scanSent(store, sieve, 'me@example.org', own)).added).toBe(1)
    doc = await loadSafe(sieve)
    expect(doc.contacts).toEqual(['ann@example.com', 'bo@example.net', 'cy@example.net', 'dee@example.net', 'eve@example.net'])
    expect(doc.scanned['INBOX.Sent.2025']).toEqual({ uidValidity: 10, uid: 1 })
  })
})
