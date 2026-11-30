import { describe, it, expect, beforeEach } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { init } from '#shared/api/compose.js'
import { testMessage } from '#shared/adapters.js'
import { BoomailError } from '#shared/errors.js'
import handler from '../../server/api/compose/init.get.js'

// Each address has its own name and signature (shared/prefs/identities.js).
const identities = {
  addresses: [
    { email: 'jo@labs.example', name: 'Jo Example', signature: 'Jo Example\nExample Labs LLC', default: true },
    { email: '*@jo.example.com', name: 'Jo Quotes', signature: 'Jo\nQuotes desk' }
  ]
}

const raw = testMessage({
  from: 'Maria Rossi <maria@example.it>', to: 'quotes@jo.example.com', subject: 'Quote for the spindle mount',
  body: 'Hi Jo,\r\nAttached are the drawings.', messageId: '<m1@example.it>',
  attachment: { name: 'drawing.pdf', type: 'application/pdf', content: '%PDF-1.4' }
})

let stubs
let fetched
beforeEach(() => {
  fetched = []
  stubs = setServerStubs({
    user: 'jo@example.com',
    prefs: { identities, signature: { sigFirst: false }, display: { timezone: 'America/Los_Angeles' } },
    mailStore: {
      fetchMessage: async (folder, uid) => {
        fetched.push([folder, uid])
        if (uid !== 42) throw new BoomailError('NOT_FOUND', 'Message not found.')
        return { uid, uidValidity: 1, flags: ['seen'], size: raw.length, internalDate: '2026-11-01T10:00:00Z', raw }
      }
    }
  })
})

describe('GET /api/compose/init', () => {
  it('new: default From, signature and the 40 MB limit', async () => {
    const res = await callRoute(init, handler)
    expect(res.status).toBe(200)
    const b = res.body
    expect(b.identities).toHaveLength(2)
    expect(b.identity).toBe(0)
    expect(b.message.from).toBe('jo@labs.example')
    expect(b.message.body.slice(b.signature.start, b.signature.end)).toBe('\n\nJo Example\nExample Labs LLC')
    expect(b.maxBytes).toBe(40960000)
    expect(b.attachments).toEqual([])
    expect(fetched).toEqual([])
  })

  it('reply: From is the address the original was sent to', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'reply', folder: 'INBOX', uid: 42 } })
    expect(res.status).toBe(200)
    const b = res.body
    expect(fetched).toEqual([['INBOX', 42]])
    expect(b.identity).toBe(1)
    expect(b.message).toMatchObject({
      from: 'quotes@jo.example.com', to: 'Maria Rossi <maria@example.it>', subject: 'Re: Quote for the spindle mount',
      inReplyTo: '<m1@example.it>', references: ['<m1@example.it>'], source: { folder: 'INBOX', uid: 42, mode: 'reply' }
    })
    expect(b.message.body).toContain('On Sun, Nov 1 2026 02:00, Maria Rossi wrote:\n> Hi Jo,\n> Attached are the drawings.')
    // That address's own name and signature.
    expect(b.identities[b.identity]).toEqual({ name: 'Jo Quotes', email: '*@jo.example.com', replyTo: '', signature: 'Jo\nQuotes desk', default: false })
    expect(b.message.body.endsWith('\n\nJo\nQuotes desk')).toBe(true)
    expect(b.attachments).toEqual([])
  })

  it('forward: the original attachments become uploads', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'forward', folder: 'INBOX', uid: 42 } })
    expect(res.status).toBe(200)
    expect(res.body.attachments).toEqual([{ id: 'u1', name: 'drawing.pdf', size: 8, type: 'application/pdf' }])
    expect(res.body.message.attachments).toEqual(['u1'])
    expect(new TextDecoder().decode(stubs.uploads.get('u1').data)).toBe('%PDF-1.4')
  })

  it('draft: reopens the saved draft and points source at it', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'draft', folder: 'INBOX.Drafts', uid: 42 } })
    expect(res.status).toBe(200)
    const b = res.body
    expect(fetched).toEqual([['INBOX.Drafts', 42]])
    expect(b.message.source).toEqual({ folder: 'INBOX.Drafts', uid: 42, mode: 'draft' })
    expect(b.message).toMatchObject({ to: 'quotes@jo.example.com', subject: 'Quote for the spindle mount' })
    expect(b.signature).toBeNull()
    expect(b.attachments.map(a => a.name)).toEqual(['drawing.pdf'])
  })

  it('edit as new: the fields and attachments of the original, with no source', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'edit-as-new', folder: 'INBOX.Sent', uid: 42 } })
    expect(res.status).toBe(200)
    const b = res.body
    expect(fetched).toEqual([['INBOX.Sent', 42]])
    expect(b.message).toMatchObject({ to: 'quotes@jo.example.com', subject: 'Quote for the spindle mount', source: null, inReplyTo: null })
    expect(b.signature).toBeNull()
    expect(b.attachments.map(a => a.name)).toEqual(['drawing.pdf'])
  })

  it('forward as attachment: the whole message as one .eml upload', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'forward-attachment', folder: 'INBOX', uid: 42 } })
    expect(res.status).toBe(200)
    expect(res.body.attachments).toEqual([{ id: 'u1', name: 'Quote for the spindle mount.eml', size: raw.length, type: 'message/rfc822' }])
  })

  it('offers the login address when the user has no entries', async () => {
    setServerStubs({ user: 'sid@example.com' })
    const res = await callRoute(init, handler, { query: { mode: 'new', to: 'mailto:a@b.c?subject=Hi' } })
    expect(res.status).toBe(200)
    expect(res.body.identities).toEqual([{ name: '', email: 'sid@example.com', replyTo: '', signature: '', default: true }])
    expect(res.body.message).toMatchObject({ from: 'sid@example.com', to: 'a@b.c', subject: 'Hi', body: '' })
    expect(res.body.signature).toBeNull()
  })

  it('sends an empty From for a wildcard default with no match', async () => {
    setServerStubs({ user: 'jo@example.com', prefs: { identities: { addresses: [{ email: '*@jo.example.com', name: 'J', default: true }] } } })
    const res = await callRoute(init, handler, { query: { mode: 'new' } })
    expect(res.status).toBe(200)
    expect(res.body.identity).toBe(0)
    expect(res.body.message.from).toBe('')
  })

  it('inserts no signature when signatures are off', async () => {
    setServerStubs({ user: 'jo@example.com', prefs: { identities, signature: { enabled: false } } })
    const res = await callRoute(init, handler, { query: { mode: 'new' } })
    expect(res.status).toBe(200)
    expect(res.body.message.body).toBe('')
    expect(res.body.signature).toBeNull()
  })

  it('fills subject and body from the query for a new message', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'new', to: 'list@example.org', subject: 'subscribe', body: 'Please add me.' } })
    expect(res.status).toBe(200)
    const b = res.body
    expect(b.message).toMatchObject({ to: 'list@example.org', subject: 'subscribe' })
    expect(b.message.body).toBe('Please add me.\n\nJo Example\nExample Labs LLC')
    expect(b.message.body.slice(b.signature.start, b.signature.end)).toBe('\n\nJo Example\nExample Labs LLC')
  })

  it('Reply to List: a to in the query replaces the reply recipient', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'reply', folder: 'INBOX', uid: 42, to: 'mailto:list@lists.example.org' } })
    expect(res.status).toBe(200)
    expect(res.body.message).toMatchObject({
      from: 'quotes@jo.example.com', to: 'list@lists.example.org', cc: '', subject: 'Re: Quote for the spindle mount',
      inReplyTo: '<m1@example.it>', references: ['<m1@example.it>'], source: { folder: 'INBOX', uid: 42, mode: 'reply' }
    })
    expect(res.body.message.body).toContain('> Hi Jo,')
  })

  it('keeps the reply subject over a subject in the query', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'reply', folder: 'INBOX', uid: 42, subject: 'other' } })
    expect(res.status).toBe(200)
    expect(res.body.message.subject).toBe('Re: Quote for the spindle mount')
  })

  it('asks for a message in reply modes', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'reply' } })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'folder' })
  })

  it('rejects an unknown mode', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'bogus' }, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error.field).toBe('mode')
  })

  it('passes NOT_FOUND through', async () => {
    const res = await callRoute(init, handler, { query: { mode: 'reply', folder: 'INBOX', uid: 7 } })
    expect(res.status).toBe(404)
  })

  it('needs a session', async () => {
    const res = await callRoute(init, handler, { session: null })
    expect(res.status).toBe(401)
  })
})
