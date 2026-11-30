// The mail backend adapters that core provides: MailStore (IMAP), Submitter
// (SMTP) and SieveStore (ManageSieve). Each has a real version and an
// in-memory fake. BOOMAIL_BACKEND=real|fake picks one. Feature routes get
// them from useMailStore(event), useSubmitter(event) and useSieve(event).
//
// The method lists below are the contract. Every method is async. Errors are
// BoomailError (shared/errors.js) with the code named in each method.
//
// The shared test suites at the end run against any adapter. The fakes pass
// them in unit tests. The real adapters pass them on staging.
//
//   import { describe, it, expect, beforeAll, afterAll } from 'vitest'
//   import { mailStoreSuite } from '#shared/adapters.js'
//   mailStoreSuite({ describe, it, expect, beforeAll, afterAll }, () => createFakeMailStore(...))

import * as s from './schema.js'
import { tree } from './api/folders.js'
import { summary } from './api/mail.js'
import { sortField, sortDir, uidValidity, uid } from './api/common.js'

export const FLAG_NAMES = Object.freeze(['seen', 'answered', 'flagged', 'draft', 'forwarded', 'mdnSent'])
// people: From, To or Cc (headers only), for the correspondence view.
export const SEARCH_WHERE = Object.freeze(['from', 'to', 'cc', 'subject', 'body', 'all', 'people'])

const bytes = s.custom(v => v instanceof Uint8Array, 'Must be a Uint8Array.')
const status = s.object({
  total: s.number({ int: true, min: 0 }),
  unseen: s.number({ int: true, min: 0 }),
  uidValidity,
  uidNext: s.number({ int: true, min: 1 })
})
const fetched = s.object({
  uid, uidValidity,
  flags: s.array(s.oneOf(FLAG_NAMES)),
  size: s.number({ int: true, min: 0 }),
  internalDate: s.string({ min: 1 }),
  raw: bytes
})
const listed = s.object({ uidValidity, total: s.number({ int: true, min: 0 }), messages: s.array(summary) })

// Each method: { args: text, returns: schema or null (no value), errors, doc }
export const MAIL_STORE = Object.freeze({
  name: 'MailStore',
  factory: 'createMailStore({ user, password, config }) -> MailStore. user is the lowercase login.',
  methods: {
    listFolders: {
      args: '{ sizes?: boolean }', returns: tree, errors: ['MAIL_SERVER'],
      doc: 'Every folder with total, unseen and role, in display order (see api/folders.js). size only when sizes is true. Delimiter from NAMESPACE.'
    },
    status: { args: 'folder', returns: status, errors: ['NOT_FOUND'], doc: 'Counts for one folder.' },
    createFolder: { args: 'path', returns: null, errors: ['FOLDER_EXISTS', 'BAD_REQUEST'], doc: 'Create and subscribe.' },
    renameFolder: { args: 'path, newPath', returns: null, errors: ['NOT_FOUND', 'FOLDER_EXISTS'], doc: 'Rename or move, children included.' },
    deleteFolder: { args: 'path', returns: null, errors: ['NOT_FOUND'], doc: 'Delete the folder and its mail.' },
    subscribeFolder: { args: 'path, subscribed: boolean', returns: null, errors: ['NOT_FOUND'], doc: 'SUBSCRIBE or UNSUBSCRIBE.' },
    listMessages: {
      args: 'folder, { sort, dir, page, size, thread, q }', returns: listed, errors: ['NOT_FOUND'],
      doc: 'One page of rows. sort is a sortField, dir asc|desc, page from 1. thread: THREAD=REFERENCES order, depth set; roots sorted by sort/dir. ' +
        'q: only rows whose Subject, From or To contains it, case-insensitive (SORT with OR SUBJECT FROM TO); total counts the matches.'
    },
    fetchMessage: {
      args: 'folder, uid', returns: fetched, errors: ['NOT_FOUND'],
      doc: 'The whole message (BODY.PEEK[]). Does not set \\Seen. The reader parses raw with postal-mime.'
    },
    fetchPart: {
      args: 'folder, uid, part', returns: s.object({ headers: bytes, body: bytes }), errors: ['NOT_FOUND'],
      doc: 'One MIME part by IMAP section number ("1", "2.1"): headers is BODY.PEEK[part.MIME], body is BODY.PEEK[part], still transfer-encoded.'
    },
    fetchSource: { args: 'folder, uid', returns: bytes, errors: ['NOT_FOUND'], doc: 'The raw RFC 822 bytes.' },
    fetchSources: {
      args: 'folder, uids',
      returns: s.object({ uidValidity, messages: s.array(s.object({ uid, internalDate: s.string({ min: 1 }), raw: bytes })) }),
      errors: ['NOT_FOUND'],
      doc: 'The raw RFC 822 bytes and INTERNALDATE (ISO) of each uid, in one UID FETCH BODY.PEEK[]. Same order as uids; ' +
        'uids that no longer exist are left out. Does not set \\Seen. Used by the download (mail.export) in small batches.'
    },
    setFlags: {
      args: 'folder, uids, { add?: flag[], remove?: flag[] }', returns: null, errors: ['NOT_FOUND'],
      doc: 'Flags are FLAG_NAMES. forwarded is $Forwarded, mdnSent is $MDNSent.'
    },
    moveMessages: {
      args: 'folder, uids, target', returns: s.object({ uids: s.array(uid) }), errors: ['NOT_FOUND'],
      doc: 'UID MOVE. Returns the new uids in target, in the same order, when the server reports them (UIDPLUS).'
    },
    copyMessages: { args: 'folder, uids, target', returns: s.object({ uids: s.array(uid) }), errors: ['NOT_FOUND'], doc: 'UID COPY.' },
    deleteMessages: {
      args: 'folder, uids', returns: null, errors: ['NOT_FOUND'],
      doc: 'Move to the Trash folder. In Trash itself, set \\Deleted and UID EXPUNGE those uids.'
    },
    expungeMessages: {
      args: 'folder, uids', returns: null, errors: ['NOT_FOUND'],
      doc: 'Delete for good, in any folder: set \\Deleted and UID EXPUNGE those uids. Used to discard drafts (user decision).'
    },
    appendMessage: {
      args: 'folder, raw: Uint8Array, { flags?: flag[], date?: Date }', returns: s.object({ uid, uidValidity }), errors: ['NOT_FOUND', 'TOO_LARGE'],
      doc: 'APPEND. Used for Drafts and Sent.'
    },
    search: {
      args: 'folder, { q, where, filter?, since?, before?, unseen?, flagged?, header?, countOnly? }',
      returns: s.object({ uidValidity, uids: s.array(uid), count: s.optional(s.number({ int: true, min: 0 })) }), errors: ['NOT_FOUND'],
      doc: 'UID SEARCH CHARSET UTF-8. where is SEARCH_WHERE; all means from, to, cc, subject or body; people means from, to or cc. ' +
        'filter, when set, also needs Subject, From or To to contain it (the list quick filter). uids come newest first (date). ' +
        'Phase 4 (AI) criteria, all ANDed (searchOptions below): an empty q adds no text criterion; since and before are ' +
        'YYYY-MM-DD days of the Date header (SENTSINCE, SENTBEFORE); unseen and flagged true or false (UNSEEN/SEEN, ' +
        'FLAGGED/UNFLAGGED); header { name, value } is HEADER name value (contains, case-insensitive); countOnly returns ' +
        'uids [] and count (ESEARCH RETURN (COUNT) when the server has it). count may also come without countOnly.'
    },
    summaries: {
      args: 'folder, uids', returns: s.object({ uidValidity, messages: s.array(summary) }), errors: ['NOT_FOUND'],
      doc: 'List rows for the given uids, in the same order (UID FETCH UID FLAGS ENVELOPE RFC822.SIZE INTERNALDATE). uids that no longer exist are left out. Used by search.'
    },
    fetchHeaders: {
      args: 'folder, uids', phase: 'ai',
      returns: s.object({ uidValidity, headers: s.array(s.object({ uid, raw: s.string() })) }), errors: ['NOT_FOUND'],
      doc: 'Phase 4 (AI). The raw header block of each uid (UID FETCH BODY.PEEK[HEADER]), as sent with CRLF and folding, ' +
        'decoded as UTF-8 (bad bytes replaced). Same order as uids; uids that no longer exist are left out. Does not set \\Seen.'
    },
    watch: {
      args: 'folder, listener(event)', returns: s.object({ stop: s.func() }), errors: ['NOT_FOUND'],
      doc: 'IDLE on its own connection, re-issued every 29 min. Calls listener({ type: "new" | "expunged" | "flags", folder, uids }). stop() ends it.'
    },
    close: { args: '', returns: null, errors: [], doc: 'LOGOUT and close every connection. Safe to call twice.' }
  }
})

export const SUBMITTER = Object.freeze({
  name: 'Submitter',
  factory: 'createSubmitter({ user, password, config }) -> Submitter. Real: localhost:587, STARTTLS, AUTH PLAIN as the user.',
  methods: {
    send: {
      args: '{ from, to: string[], raw: Uint8Array }',
      returns: s.object({ accepted: s.array(s.string()), response: s.string() }),
      errors: ['SENDER_REFUSED', 'RECIPIENT_REFUSED', 'AUTH_FAILED', 'TOO_LARGE', 'MAIL_SERVER'],
      doc: 'MAIL FROM from, RCPT TO each of to, DATA raw. SENDER_REFUSED when the server refuses MAIL FROM ' +
        '(the login does not own the address); detail.reply holds the server reply. RECIPIENT_REFUSED names the address in detail.address. ' +
        'The message is sent only when every recipient is accepted.'
    },
    close: { args: '', returns: null, errors: [], doc: 'QUIT. Safe to call twice.' }
  }
})

export const SIEVE_STORE = Object.freeze({
  name: 'SieveStore',
  factory: 'createSieveStore({ user, password, config }) -> SieveStore. Real: ManageSieve on 127.0.0.1:4190.',
  methods: {
    listScripts: { args: '', returns: s.array(s.object({ name: s.string({ min: 1 }), active: s.boolean() })), errors: ['MAIL_SERVER'], doc: 'LISTSCRIPTS.' },
    getScript: { args: 'name', returns: s.nullable(s.string()), errors: ['MAIL_SERVER'], doc: 'GETSCRIPT. null when there is no such script.' },
    checkScript: {
      args: 'content',
      returns: s.object({ ok: s.boolean(), errors: s.array(s.object({ line: s.nullable(s.number({ int: true, min: 1 })), message: s.string() })) }),
      errors: ['MAIL_SERVER'],
      doc: 'CHECKSCRIPT. A bad script is not an error: ok is false and errors name the lines.'
    },
    putScript: { args: 'name, content', returns: null, errors: ['SIEVE_ERROR', 'TOO_LARGE'], doc: 'PUTSCRIPT. SIEVE_ERROR with detail.line on a bad script.' },
    setActive: { args: 'name', returns: null, errors: ['NOT_FOUND'], doc: 'SETACTIVE. An empty name turns every script off.' },
    deleteScript: { args: 'name', returns: null, errors: ['NOT_FOUND', 'SIEVE_ERROR'], doc: 'DELETESCRIPT. The active script cannot be deleted.' },
    close: { args: '', returns: null, errors: [], doc: 'LOGOUT. Safe to call twice.' }
  }
})

export const ADAPTERS = Object.freeze({ MailStore: MAIL_STORE, Submitter: SUBMITTER, SieveStore: SIEVE_STORE })

// ---------------------------------------------------------------------------
// Test helpers

const enc = new TextEncoder()
const dec = new TextDecoder()

// A small RFC 822 message for tests, with CRLF line ends.
export function testMessage({
  from = 'Ann Example <ann@example.com>', to = 'test@example.com', cc, subject = 'Test', date = new Date('2026-11-01T10:00:00Z'),
  body = 'Hello.', messageId, inReplyTo, references, attachment
} = {}) {
  const h = [`From: ${from}`, `To: ${to}`]
  if (cc) h.push(`Cc: ${cc}`)
  h.push(`Subject: ${subject}`, `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${messageId || `<${Math.random().toString(36).slice(2)}@boomail.test>`}`)
  if (inReplyTo) h.push(`In-Reply-To: ${inReplyTo}`)
  if (references) h.push(`References: ${references}`)
  h.push('MIME-Version: 1.0')
  let text
  if (attachment) {
    const b = 'bm-boundary-1'
    h.push(`Content-Type: multipart/mixed; boundary="${b}"`)
    text = [...h, '', `--${b}`, 'Content-Type: text/plain; charset=utf-8', '', body, `--${b}`,
      `Content-Type: ${attachment.type || 'application/octet-stream'}; name="${attachment.name}"`,
      `Content-Disposition: attachment; filename="${attachment.name}"`, 'Content-Transfer-Encoding: base64', '',
      btoa(attachment.content), `--${b}--`, ''].join('\r\n')
  } else {
    h.push('Content-Type: text/plain; charset=utf-8')
    text = [...h, '', body, ''].join('\r\n')
  }
  return enc.encode(text)
}

const text = b => dec.decode(b)
const rand = () => Math.random().toString(36).slice(2, 8)

// Methods with phase 'ai' are checked only when the suite runs with { ai: true }.
function checkShape(t, def, adapter, { ai = false } = {}) {
  t.it(`has every ${def.name} method`, () => {
    for (const [m, d] of Object.entries(def.methods)) {
      if (d.phase === 'ai' && !ai) continue
      t.expect(typeof adapter()[m], m).toBe('function')
    }
  })
}

function valid(t, schema, value) {
  const r = s.check(schema, value)
  t.expect(r.errors).toEqual([])
  return r.value
}

// ---------------------------------------------------------------------------
// MailStore suite. factory() returns a logged-in MailStore whose user owns an
// INBOX and a Trash folder. The suite works in its own test folders under
// INBOX and removes them at the end, so it is safe on a staging account.
//
// ai: true adds the phase 4 cases: fetchHeaders and the search criteria
// since, before, unseen, flagged, header and countOnly. They are off by
// default so the adapters stay green until they gain them. To enable them,
// pass the option where the adapter runs the suite:
//   fake (4.F): layers/core/server/adapters/fake/test/contract.test.js
//     mailStoreSuite(t, () => createMailStore(login), { timeout: 2000, ai: true })
//   real (4.I): layers/core/server/adapters/real/test/contract.test.js (and staging.test.js in 4.10)
//     mailStoreSuite(t, () => createMailStore({ user, password, config }), { timeout: 5000, ai: true })

export function mailStoreSuite(t, factory, { timeout = 10000, ai = false } = {}) {
  const { describe, it, expect, beforeAll, afterAll } = t
  let store, d, base, other, trash
  const ids = {}

  describe('MailStore contract', () => {
    beforeAll(async () => {
      store = await factory()
      const folders = await store.listFolders({})
      d = folders.delimiter
      trash = folders.folders.find(f => f.role === 'trash')?.path
      const tag = rand()
      base = `INBOX${d}bm-test-${tag}`
      other = `INBOX${d}bm-test-${tag}-b`
      await store.createFolder(base)
      await store.createFolder(other)
      const msgs = [
        ['a', testMessage({ subject: 'Alpha apples', from: 'Cy <cy@example.com>', date: new Date('2026-11-01T10:00:00Z'), messageId: '<a@bm.test>' })],
        ['b', testMessage({ subject: 'Bravo bananas', from: 'Ann <ann@example.com>', date: new Date('2026-11-03T10:00:00Z'), body: 'x'.repeat(2000), messageId: '<b@bm.test>' })],
        ['c', testMessage({ subject: 'Re: Alpha apples', from: 'Bo <bo@example.com>', date: new Date('2026-11-02T10:00:00Z'), messageId: '<c@bm.test>', inReplyTo: '<a@bm.test>', references: '<a@bm.test>',
          attachment: { name: 'note.txt', type: 'text/plain', content: 'attached text' } })]
      ]
      for (const [k, raw] of msgs) ids[k] = (await store.appendMessage(base, raw, { flags: [] })).uid
    }, timeout)

    afterAll(async () => {
      if (!store) return
      for (const f of [base, other, `${base}-renamed`]) await store.deleteFolder(f).catch(() => {})
      await store.close()
    }, timeout)

    checkShape(t, MAIL_STORE, () => store, { ai })

    it('lists folders with INBOX, Trash and the test folders', async () => {
      const r = valid(t, MAIL_STORE.methods.listFolders.returns, await store.listFolders({ sizes: true }))
      const inbox = r.folders.find(f => f.path === 'INBOX')
      expect(inbox?.role).toBe('inbox')
      expect(trash).toBeTruthy()
      const f = r.folders.find(x => x.path === base)
      expect(f).toMatchObject({ parent: 'INBOX', total: 3, unseen: 3 })
      expect(f.size).toBeGreaterThan(2000)
    }, timeout)

    it('reports status', async () => {
      const st = valid(t, status, await store.status(base))
      expect(st).toMatchObject({ total: 3, unseen: 3 })
      expect(st.uidNext).toBeGreaterThan(ids.c)
    }, timeout)

    it('creates, subscribes, renames and deletes a folder', async () => {
      const p = `${base}${d}child`
      await store.createFolder(p)
      await expect(store.createFolder(p)).rejects.toMatchObject({ code: 'FOLDER_EXISTS' })
      await store.subscribeFolder(p, false)
      let f = (await store.listFolders({})).folders.find(x => x.path === p)
      expect(f).toMatchObject({ subscribed: false, total: 0, level: 2 })
      await store.subscribeFolder(p, true)
      await store.renameFolder(p, `${base}-renamed`)
      const paths = (await store.listFolders({})).folders.map(x => x.path)
      expect(paths).toContain(`${base}-renamed`)
      expect(paths).not.toContain(p)
      await store.deleteFolder(`${base}-renamed`)
      expect((await store.listFolders({})).folders.map(x => x.path)).not.toContain(`${base}-renamed`)
      await expect(store.status(p)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }, timeout)

    it('sorts and pages the message list', async () => {
      const opts = { sort: 'date', dir: 'desc', page: 1, size: 50, thread: false }
      const r = valid(t, listed, await store.listMessages(base, opts))
      expect(r.total).toBe(3)
      expect(r.messages.map(m => m.uid)).toEqual([ids.b, ids.c, ids.a])
      expect(r.messages[0]).toMatchObject({ subject: 'Bravo bananas', depth: 0 })
      expect(r.messages[0].from[0]).toEqual({ name: 'Ann', address: 'ann@example.com' })
      const bySubject = await store.listMessages(base, { ...opts, sort: 'subject', dir: 'asc' })
      expect(bySubject.messages.map(m => m.uid)).toEqual([ids.a, ids.c, ids.b]) // "Re: " is ignored
      const bySize = await store.listMessages(base, { ...opts, sort: 'size', dir: 'desc' })
      expect(bySize.messages[0].uid).toBe(ids.b)
      const p2 = await store.listMessages(base, { ...opts, size: 2, page: 2 })
      expect(p2.total).toBe(3)
      expect(p2.messages.map(m => m.uid)).toEqual([ids.a])
    }, timeout)

    it('filters the list by subject, from or to, case-insensitive, on every page', async () => {
      const opts = { sort: 'date', dir: 'desc', page: 1, size: 50, thread: false }
      const uids = async (q, more = {}) => (await store.listMessages(base, { ...opts, ...more, q })).messages.map(m => m.uid)
      expect(await uids('APPLES')).toEqual([ids.c, ids.a])
      expect(await uids('ann@EXAMPLE')).toEqual([ids.b])
      expect(await uids('bo')).toEqual([ids.c])
      expect(await uids('TEST@example.com', { sort: 'subject', dir: 'asc' })).toEqual([ids.a, ids.c, ids.b])
      expect(await uids('xxxx')).toEqual([]) // not the body
      expect(await uids('  ')).toHaveLength(3) // blank: the whole folder
      const p2 = await store.listMessages(base, { ...opts, size: 1, page: 2, q: 'apples' })
      expect(p2.total).toBe(2)
      expect(p2.messages.map(m => m.uid)).toEqual([ids.a])
      const threaded = await store.listMessages(base, { ...opts, thread: true, q: 'apples' })
      expect(threaded.messages.map(m => [m.uid, m.depth])).toEqual([[ids.a, 0], [ids.c, 1]])
    }, timeout)

    it('threads by references', async () => {
      const r = await store.listMessages(base, { sort: 'date', dir: 'desc', page: 1, size: 50, thread: true })
      const depth = Object.fromEntries(r.messages.map(m => [m.uid, m.depth]))
      expect(depth).toEqual({ [ids.a]: 0, [ids.b]: 0, [ids.c]: 1 })
      const order = r.messages.map(m => m.uid)
      expect(order.indexOf(ids.c)).toBe(order.indexOf(ids.a) + 1)
    }, timeout)

    it('fetches a message, a part and the source without setting \\Seen', async () => {
      const m = valid(t, fetched, await store.fetchMessage(base, ids.c))
      expect(text(m.raw)).toContain('Subject: Re: Alpha apples')
      expect(m.flags).not.toContain('seen')
      const src = await store.fetchSource(base, ids.c)
      expect(text(src).replace(/\r\n/g, '\n')).toBe(text(m.raw).replace(/\r\n/g, '\n'))
      const many = valid(t, MAIL_STORE.methods.fetchSources.returns, await store.fetchSources(base, [ids.c, 999999, ids.a]))
      expect(many.messages.map(x => x.uid)).toEqual([ids.c, ids.a])
      expect(text(many.messages[0].raw).replace(/\r\n/g, '\n')).toBe(text(m.raw).replace(/\r\n/g, '\n'))
      expect(many.messages[0].internalDate).toBe(m.internalDate)
      const part = await store.fetchPart(base, ids.c, '2')
      expect(text(part.headers)).toContain('note.txt')
      expect(atob(text(part.body).replace(/\s+/g, ''))).toBe('attached text')
      expect((await store.status(base)).unseen).toBe(3)
      await expect(store.fetchMessage(base, 999999)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }, timeout)

    it('sets and clears flags', async () => {
      await store.setFlags(base, [ids.a, ids.b], { add: ['seen', 'flagged'] })
      let r = await store.listMessages(base, { sort: 'date', dir: 'asc', page: 1, size: 50, thread: false })
      expect(r.messages.find(m => m.uid === ids.a).flags).toMatchObject({ seen: true, flagged: true, answered: false })
      expect((await store.status(base)).unseen).toBe(1)
      await store.setFlags(base, [ids.a], { remove: ['seen'], add: ['answered', 'forwarded', 'mdnSent'] })
      r = await store.listMessages(base, { sort: 'date', dir: 'asc', page: 1, size: 50, thread: false })
      expect(r.messages.find(m => m.uid === ids.a).flags).toMatchObject({ seen: false, answered: true, forwarded: true, mdnSent: true })
    }, timeout)

    it('searches by field', async () => {
      const sr = valid(t, MAIL_STORE.methods.search.returns, await store.search(base, { q: 'apples', where: 'subject' }))
      expect(sr.uids).toEqual([ids.c, ids.a])
      expect((await store.search(base, { q: 'ann@example.com', where: 'from' })).uids).toEqual([ids.b])
      expect((await store.search(base, { q: 'bananas', where: 'all' })).uids).toEqual([ids.b])
      expect((await store.search(base, { q: 'nothing-matches-this', where: 'all' })).uids).toEqual([])
      // people: From, To or Cc only, newest first.
      expect((await store.search(base, { q: 'bo@example.com', where: 'people' })).uids).toEqual([ids.c])
      expect((await store.search(base, { q: 'test@example.com', where: 'people' })).uids).toEqual([ids.b, ids.c, ids.a])
      expect((await store.search(base, { q: 'apples', where: 'people' })).uids).toEqual([])
      // filter: also Subject, From or To.
      expect((await store.search(base, { q: 'test@example.com', where: 'people', filter: 'ALPHA' })).uids).toEqual([ids.c, ids.a])
      expect((await store.search(base, { q: 'apples', where: 'subject', filter: 'bo@' })).uids).toEqual([ids.c])
      expect((await store.search(base, { q: 'apples', where: 'subject', filter: '' })).uids).toEqual([ids.c, ids.a])
    }, timeout)

    if (ai) {
      // Flags here, from the test above: a flagged and answered but unseen;
      // b seen and flagged; c none.
      it('searches by day, flags and header, and counts (ai)', async () => {
        const find = async opts => (await store.search(base, { q: '', where: 'all', ...opts })).uids
        expect(await find({ since: '2026-11-02' })).toEqual([ids.b, ids.c])
        expect(await find({ before: '2026-11-02' })).toEqual([ids.a])
        expect(await find({ since: '2026-11-02', before: '2026-11-03' })).toEqual([ids.c])
        expect(await find({ unseen: true })).toEqual([ids.c, ids.a])
        expect(await find({ unseen: false })).toEqual([ids.b])
        expect(await find({ flagged: true })).toEqual([ids.b, ids.a])
        expect(await find({ flagged: false })).toEqual([ids.c])
        expect(await find({ header: { name: 'Message-ID', value: 'b@bm.test' } })).toEqual([ids.b])
        expect(await find({ header: { name: 'In-Reply-To', value: '<A@BM.TEST>' } })).toEqual([ids.c])
        expect(await find({ q: 'apples', where: 'subject', flagged: false })).toEqual([ids.c])
        expect(await find({})).toHaveLength(3)
        const n = valid(t, MAIL_STORE.methods.search.returns, await store.search(base, { q: 'apples', where: 'subject', countOnly: true }))
        expect(n).toMatchObject({ uids: [], count: 2 })
        expect((await store.search(base, { q: '', where: 'all', unseen: true, countOnly: true })).count).toBe(2)
      }, timeout)

      it('fetches raw headers without bodies or \\Seen (ai)', async () => {
        const r = valid(t, MAIL_STORE.methods.fetchHeaders.returns, await store.fetchHeaders(base, [ids.c, 999999, ids.a]))
        expect(r.headers.map(h => h.uid)).toEqual([ids.c, ids.a])
        expect(r.headers[0].raw).toMatch(/^In-Reply-To: <a@bm\.test>\r?$/m)
        expect(r.headers[0].raw).toContain('Subject: Re: Alpha apples')
        expect(r.headers[0].raw).not.toContain('attached text')
        expect(r.headers[1].raw).toContain('Message-ID: <a@bm.test>')
        expect(r.headers[1].raw).not.toContain('Hello.')
        const st = await store.listMessages(base, { sort: 'date', dir: 'asc', page: 1, size: 50, thread: false })
        expect(st.messages.find(m => m.uid === ids.c).flags.seen).toBe(false)
      }, timeout)
    }

    it('copies, moves and deletes to Trash', async () => {
      const c = await store.copyMessages(base, [ids.b], other)
      expect(c.uids.length).toBe(1)
      expect((await store.status(other)).total).toBe(1)
      expect((await store.status(base)).total).toBe(3)
      const mv = await store.moveMessages(base, [ids.a], other)
      expect(mv.uids.length).toBe(1)
      expect((await store.status(base)).total).toBe(2)
      expect((await store.status(other)).total).toBe(2)
      const before = (await store.status(trash)).total
      await store.deleteMessages(other, [mv.uids[0]])
      expect((await store.status(other)).total).toBe(1)
      expect((await store.status(trash)).total).toBe(before + 1)
      const inTrash = await store.search(trash, { q: 'Alpha apples', where: 'subject' })
      await store.deleteMessages(trash, inTrash.uids)
      expect((await store.status(trash)).total).toBe(before + 1 - inTrash.uids.length)
    }, timeout)

    it('appends with flags and keeps uidValidity', async () => {
      const before = await store.status(base)
      const r = await store.appendMessage(base, testMessage({ subject: 'Draft' }), { flags: ['seen', 'draft'] })
      expect(r.uidValidity).toBe(before.uidValidity)
      const m = await store.fetchMessage(base, r.uid)
      expect(m.flags).toEqual(expect.arrayContaining(['seen', 'draft']))
    }, timeout)

    it('watches a folder for new mail', async () => {
      const events = []
      const w = await store.watch(base, e => events.push(e))
      try {
        const { uid: nu } = await store.appendMessage(base, testMessage({ subject: 'Watched' }), {})
        const end = Date.now() + timeout - 1000
        while (!events.some(e => e.type === 'new' && e.uids.includes(nu)) && Date.now() < end) {
          await new Promise(r => setTimeout(r, 50))
        }
        expect(events.find(e => e.type === 'new')).toMatchObject({ folder: base, uids: [nu] })
      } finally {
        await w.stop()
      }
    }, timeout)
  })
}

// ---------------------------------------------------------------------------
// Submitter suite. ctx.sender is an address the login owns, ctx.refused one
// it does not own, ctx.recipient a mailbox that accepts mail.

export function submitterSuite(t, factory, ctx = {}) {
  const { describe, it, expect, beforeAll, afterAll } = t
  const { sender = 'test@example.com', refused = 'someone@elsewhere.example', recipient = 'test@example.com', timeout = 10000 } = ctx
  let sub

  describe('Submitter contract', () => {
    beforeAll(async () => { sub = await factory() }, timeout)
    afterAll(async () => { await sub?.close() }, timeout)
    checkShape(t, SUBMITTER, () => sub)

    it('sends from an owned address', async () => {
      const raw = testMessage({ from: sender, to: recipient, subject: `boomail submitter test ${rand()}` })
      const r = valid(t, SUBMITTER.methods.send.returns, await sub.send({ from: sender, to: [recipient], raw }))
      expect(r.accepted).toEqual([recipient])
    }, timeout)

    it('names a refused sender', async () => {
      const raw = testMessage({ from: refused, to: recipient })
      await expect(sub.send({ from: refused, to: [recipient], raw })).rejects.toMatchObject({ code: 'SENDER_REFUSED' })
    }, timeout)

    it('can send again after a refusal', async () => {
      const raw = testMessage({ from: sender, to: recipient })
      expect((await sub.send({ from: sender, to: [recipient], raw })).accepted).toEqual([recipient])
    }, timeout)
  })
}

// ---------------------------------------------------------------------------
// SieveStore suite. Restores the user's active script at the end.

export function sieveStoreSuite(t, factory, { timeout = 10000 } = {}) {
  const { describe, it, expect, beforeAll, afterAll } = t
  const name = `bm-test-${rand()}`
  const good = 'require ["fileinto", "mailbox"];\r\nif header :contains "subject" "x" { fileinto :create "INBOX.x"; stop; }\r\n'
  const bad = 'require ["fileinto"];\r\nif header :contains "subject" {\r\n'
  let sv, wasActive

  describe('SieveStore contract', () => {
    beforeAll(async () => {
      sv = await factory()
      wasActive = (await sv.listScripts()).find(x => x.active)?.name || ''
    }, timeout)
    afterAll(async () => {
      if (!sv) return
      await sv.setActive(wasActive).catch(() => {})
      await sv.deleteScript(name).catch(() => {})
      await sv.close()
    }, timeout)
    checkShape(t, SIEVE_STORE, () => sv)

    it('checks scripts', async () => {
      const ok = valid(t, SIEVE_STORE.methods.checkScript.returns, await sv.checkScript(good))
      expect(ok).toEqual({ ok: true, errors: [] })
      const no = await sv.checkScript(bad)
      expect(no.ok).toBe(false)
      expect(no.errors.length).toBeGreaterThan(0)
    }, timeout)

    it('puts, gets, activates and deletes a script', async () => {
      expect(await sv.getScript(name)).toBe(null)
      await sv.putScript(name, good)
      expect((await sv.getScript(name)).replace(/\r\n/g, '\n')).toBe(good.replace(/\r\n/g, '\n'))
      await sv.setActive(name)
      const list = valid(t, SIEVE_STORE.methods.listScripts.returns, await sv.listScripts())
      expect(list.find(x => x.name === name)).toEqual({ name, active: true })
      await expect(sv.deleteScript(name)).rejects.toMatchObject({ code: 'SIEVE_ERROR' })
      await sv.setActive(wasActive)
      await sv.deleteScript(name)
      expect(await sv.getScript(name)).toBe(null)
    }, timeout)

    it('refuses a bad script', async () => {
      await expect(sv.putScript(name, bad)).rejects.toMatchObject({ code: 'SIEVE_ERROR' })
    }, timeout)
  })
}

// Search options (MailStore.search), for the fakes and the real adapters.
// The phase 4 criteria are optional and ANDed with q.
export const searchOptions = s.object({
  q: s.optional(s.string({ max: 1000 }), ''),
  where: s.optional(s.oneOf(SEARCH_WHERE), 'all'),
  filter: s.optional(s.string({ max: 1000 })),
  since: s.optional(s.string({ pattern: /^\d{4}-\d{2}-\d{2}$/ })),
  before: s.optional(s.string({ pattern: /^\d{4}-\d{2}-\d{2}$/ })),
  unseen: s.optional(s.boolean()),
  flagged: s.optional(s.boolean()),
  header: s.optional(s.object({ name: s.string({ min: 1, max: 200, pattern: /^[!-9;-~]+$/ }), value: s.string({ max: 1000 }) })),
  countOnly: s.optional(s.boolean(), false)
})

// Used by the fakes and the real adapters to check list options.
export const listOptions = s.object({
  sort: s.optional(sortField, 'date'),
  dir: s.optional(sortDir, 'desc'),
  page: s.optional(s.number({ int: true, min: 1 }), 1),
  size: s.optional(s.number({ int: true, min: 1, max: 1000 }), 50),
  thread: s.optional(s.boolean(), false),
  // Quick filter: only messages whose Subject, From or To contains q
  // (IMAP SEARCH, case-insensitive). Empty: the whole folder.
  q: s.optional(s.string({ max: 1000 }), '')
})
