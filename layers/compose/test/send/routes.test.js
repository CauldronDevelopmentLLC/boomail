// Contract tests for the attachment, draft and send routes. Every response is
// checked against shared/api/compose.js by callRoute.

import { describe, it, expect, beforeEach } from 'vitest'
import PostalMime from 'postal-mime'
import { callRoute, setServerStubs } from '#test/contract.js'
import { upload, removeUpload, saveDraft, discardDraft as discardEndpoint, send } from '#shared/api/compose.js'
import uploadRoute from '../../server/api/attachments/index.post.js'
import removeRoute from '../../server/api/attachments/[id].delete.js'
import draftRoute from '../../server/api/drafts/[id].put.js'
import discardRoute from '../../server/api/drafts/[id].delete.js'
import sendRoute from '../../server/api/send.post.js'
import { clearCopies, discardDraft } from '../../server/lib/message.js'
import { sendLimiter } from '../../server/lib/send-limit.js'
import { createStore, createSubmitter, prefsWith, draftMessage } from './fixtures.js'

let store, submitter, stubs

function setup({ submitterOpts, identities } = {}) {
  store = createStore()
  submitter = createSubmitter(submitterOpts)
  stubs = setServerStubs({ mailStore: store.impl, submitter: submitter.impl, prefs: prefsWith(identities) })
  return stubs
}

const parse = raw => PostalMime.parse(raw)

beforeEach(() => {
  clearCopies()
  sendLimiter.clear()
  setup()
})

function form(files) {
  const fd = new FormData()
  for (const [name, text, type] of files) fd.append('files', new Blob([text], { type }), name)
  return fd
}

describe('POST /api/attachments', () => {
  it('stores many files and returns one entry each, in order', async () => {
    const res = await callRoute(upload, uploadRoute, {
      body: form([['a.txt', 'hello', 'text/plain'], ['b.png', 'PNGDATA', 'image/png'], ['c.zip', 'z'.repeat(1000), '']])
    })
    expect(res.status).toBe(200)
    expect(res.body.attachments.map(a => [a.name, a.size, a.type]))
      .toEqual([['a.txt', 5, 'text/plain'], ['b.png', 7, 'image/png'], ['c.zip', 1000, 'application/octet-stream']])
    expect(stubs.uploads.size).toBe(3)
  })

  it('strips paths from file names', async () => {
    const res = await callRoute(upload, uploadRoute, { body: form([['C:\\Users\\jo\\report.pdf', 'x', 'application/pdf']]) })
    expect(res.body.attachments[0].name).toBe('report.pdf')
  })

  it('answers BAD_REQUEST without files', async () => {
    const fd = new FormData()
    fd.append('other', 'x')
    const res = await callRoute(upload, uploadRoute, { body: fd })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'files' })
  })

  it('needs the X-Boomail header and a session', async () => {
    expect((await callRoute(upload, uploadRoute, { body: form([['a', 'b', 'text/plain']]), headers: { 'x-boomail': '0' } })).body.error.code).toBe('CSRF')
    expect((await callRoute(upload, uploadRoute, { body: form([['a', 'b', 'text/plain']]), session: null })).status).toBe(401)
  })
})

describe('DELETE /api/attachments/:id', () => {
  it('removes an upload and answers 204', async () => {
    const r = await callRoute(upload, uploadRoute, { body: form([['a.txt', 'hello', 'text/plain']]) })
    const id = r.body.attachments[0].id
    const res = await callRoute(removeUpload, removeRoute, { params: { id } })
    expect(res.status).toBe(204)
    expect(stubs.uploads.size).toBe(0)
  })

  it('answers NOT_FOUND for an unknown id', async () => {
    const res = await callRoute(removeUpload, removeRoute, { params: { id: 'nope' } })
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })
})

describe('PUT /api/drafts/:id', () => {
  it('appends the draft to Drafts with \\Draft', async () => {
    const res = await callRoute(saveDraft, draftRoute, { params: { id: 'd1' }, body: draftMessage({ bcc: 'boss@example.com' }) })
    expect(res.status).toBe(200)
    expect(res.body.folder).toBe('INBOX.Drafts')
    const m = store.boxes['INBOX.Drafts'].get(res.body.uid)
    expect(m.flags).toEqual(['draft', 'seen'])
    const p = await parse(m.raw)
    expect(p.subject).toBe('Re: Quote for the spindle mount')
    expect(p.bcc.map(a => a.address)).toEqual(['boss@example.com'])
    expect(p.headers.find(h => h.key === 'x-boomail-draft')?.value).toBe('d1')
    expect(Date.parse(res.body.savedAt)).toBeGreaterThan(0)
  })

  it('removes the previous copy on each save', async () => {
    const a = await callRoute(saveDraft, draftRoute, { params: { id: 'd1' }, body: draftMessage({ body: 'one' }) })
    const b = await callRoute(saveDraft, draftRoute, { params: { id: 'd1' }, body: draftMessage({ body: 'two' }) })
    expect(b.body.uid).not.toBe(a.body.uid)
    expect([...store.boxes['INBOX.Drafts'].keys()]).toEqual([b.body.uid])
    expect(store.boxes['INBOX.Trash'].size).toBe(0) // expunged, not moved to Trash
    expect(store.log.filter(e => e[0] === 'expunge')).toEqual([['expunge', 'INBOX.Drafts', [a.body.uid]]])
    expect(store.log.some(e => e[0] === 'move' || e[0] === 'delete')).toBe(false)
  })

  it('needs a whole From address', async () => {
    const res = await callRoute(saveDraft, draftRoute, { params: { id: 'd1' }, body: draftMessage({ from: '' }) })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'from' })
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
  })

  it('keeps separate drafts apart', async () => {
    await callRoute(saveDraft, draftRoute, { params: { id: 'd1' }, body: draftMessage() })
    await callRoute(saveDraft, draftRoute, { params: { id: 'd2' }, body: draftMessage() })
    expect(store.boxes['INBOX.Drafts'].size).toBe(2)
  })

  it('replaces the draft the user opened from Drafts', async () => {
    const old = await store.impl.appendMessage('INBOX.Drafts', new TextEncoder().encode('Subject: old\r\n\r\nold\r\n'), { flags: ['draft'] })
    const body = draftMessage({ source: { folder: 'INBOX.Drafts', uid: old.uid, mode: 'draft' } })
    const res = await callRoute(saveDraft, draftRoute, { params: { id: 'd3' }, body })
    expect([...store.boxes['INBOX.Drafts'].keys()]).toEqual([res.body.uid])
  })

  it('saves half-typed addresses and attachments', async () => {
    const up = await callRoute(upload, uploadRoute, { body: form([['a.txt', 'hello', 'text/plain']]) })
    const body = draftMessage({ to: 'maria@example.it, mar', attachments: [up.body.attachments[0].id, 'gone'] })
    const res = await callRoute(saveDraft, draftRoute, { params: { id: 'd1' }, body })
    expect(res.status).toBe(200)
    const p = await parse(store.boxes['INBOX.Drafts'].get(res.body.uid).raw)
    expect(p.to.map(a => a.address)).toEqual(['maria@example.it'])
    expect(p.attachments.map(a => a.filename)).toEqual(['a.txt'])
  })
})

describe('POST /api/send', () => {
  async function sendOk(message, draftId = 'd1') {
    const res = await callRoute(send, sendRoute, { body: { draftId, message } })
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    return res
  }

  it('submits with envelope sender = From and appends to Sent', async () => {
    const res = await sendOk(draftMessage({ cc: '"Doe, Bo" <bo@example.com>', bcc: 'hidden@example.com' }))
    expect(res.body.messageId).toMatch(/^<.+@labs\.example>$/)
    expect(submitter.sent).toHaveLength(1)
    const s = submitter.sent[0]
    expect(s.from).toBe('jo@labs.example')
    expect(s.to).toEqual(['maria@example.it', 'bo@example.com', 'hidden@example.com'])
    const p = await parse(s.raw)
    expect(p.from).toMatchObject({ address: 'jo@labs.example', name: 'Jo Example' })
    expect(p.cc[0]).toMatchObject({ name: 'Doe, Bo', address: 'bo@example.com' })
    expect(p.bcc || []).toEqual([]) // never written on send
    expect(p.messageId).toBe(res.body.messageId)
    const sent = [...store.boxes['INBOX.Sent'].values()]
    expect(sent).toHaveLength(1)
    expect(sent[0].flags).toEqual(['seen'])
    expect(sent[0].raw).toBe(s.raw)
  })

  it('sends from a wildcard address and uses the entry name', async () => {
    await sendOk(draftMessage({ from: 'quotes@jo.example.com' }))
    expect(submitter.sent[0].from).toBe('quotes@jo.example.com')
    const p = await parse(submitter.sent[0].raw)
    expect(p.from).toEqual({ name: 'Jo Quotes', address: 'quotes@jo.example.com' })
  })

  it('takes the From display name from the chosen address', async () => {
    await sendOk(draftMessage({ from: 'jo@example.com' }))
    const p = await parse(submitter.sent[0].raw)
    expect(p.from).toEqual({ name: 'Jo C', address: 'jo@example.com' })
  })

  it('adds the identity Reply-To, priority and receipt request', async () => {
    await sendOk(draftMessage({ from: 'jo@example.com', priority: 'high', requestMdn: true, inReplyTo: '<a@x>', references: ['<a@x>'] }))
    const p = await parse(submitter.sent[0].raw)
    expect(p.replyTo[0].address).toBe('replies@example.com')
    expect(p.inReplyTo).toBe('<a@x>')
    expect(p.references).toBe('<a@x>')
    const header = k => p.headers.find(h => h.key === k)?.value
    expect(header('x-priority')).toMatch(/^1/)
    expect(header('disposition-notification-to')).toBe('jo@example.com')
  })

  it('sends attachments and removes the uploads', async () => {
    const up = await callRoute(upload, uploadRoute, { body: form([['a.txt', 'hello', 'text/plain'], ['b.bin', 'xyz', '']]) })
    const ids = up.body.attachments.map(a => a.id)
    await sendOk(draftMessage({ attachments: ids }))
    const p = await parse(submitter.sent[0].raw)
    expect(p.attachments.map(a => a.filename)).toEqual(['a.txt', 'b.bin'])
    expect(new TextDecoder().decode(p.attachments[0].content)).toBe('hello')
    expect(stubs.uploads.size).toBe(0)
  })

  it('tells the filters layer whom it sent to, once, after the send worked', async () => {
    await sendOk(draftMessage({ to: 'Ann <ann@example.com>, ANN@example.com', cc: 'bo@example.net', bcc: 'cy@example.net' }))
    // One per address (the contacts list lowercases them).
    expect(stubs.sent).toEqual([['ANN@example.com', 'bo@example.net', 'cy@example.net']])
  })

  it('deletes the saved draft', async () => {
    const d = await callRoute(saveDraft, draftRoute, { params: { id: 'd9' }, body: draftMessage() })
    expect(store.boxes['INBOX.Drafts'].has(d.body.uid)).toBe(true)
    await sendOk(draftMessage(), 'd9')
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
    expect(store.boxes['INBOX.Trash'].size).toBe(0)
  })

  it('sets \\Answered on the original of a reply and $Forwarded on a forward', async () => {
    const orig = await store.impl.appendMessage('INBOX', new TextEncoder().encode('Subject: q\r\n\r\nq\r\n'), { flags: ['seen'] })
    await sendOk(draftMessage({ source: { folder: 'INBOX', uid: orig.uid, mode: 'reply' } }))
    expect(store.boxes.INBOX.get(orig.uid).flags).toEqual(['seen', 'answered'])
    await sendOk(draftMessage({ source: { folder: 'INBOX', uid: orig.uid, mode: 'forward' } }), 'd2')
    expect(store.boxes.INBOX.get(orig.uid).flags).toContain('forwarded')
  })

  it('still answers 200 when the original is gone', async () => {
    await sendOk(draftMessage({ source: { folder: 'INBOX', uid: 4242, mode: 'reply-all' } }))
    expect(submitter.sent).toHaveLength(1)
  })

  it('says which From address the mail server refused, and why', async () => {
    setup({ submitterOpts: { refuse: 'quotes@jo.example.com' } })
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ from: 'quotes@jo.example.com' }) } })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'SENDER_REFUSED', field: 'from' })
    expect(res.body.error.message).toContain('quotes@jo.example.com')
    expect(res.body.error.message).toContain('553 5.7.1')
    expect(store.boxes['INBOX.Sent'].size).toBe(0) // nothing goes to Sent
  })

  it('names the field of a refused recipient', async () => {
    setup({ submitterOpts: { refuseRecipient: 'bo@example.com' } })
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ cc: 'bo@example.com' }) } })
    expect(res.body.error).toMatchObject({ code: 'RECIPIENT_REFUSED', field: 'cc' })
    expect(res.body.error.message).toContain('bo@example.com')
    expect(store.boxes['INBOX.Sent'].size).toBe(0)
  })

  it('rejects a From that is not one of the user\'s addresses', async () => {
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ from: 'someone@else.org' }) } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'from' })
    expect(submitter.sent).toHaveLength(0)
  })

  it('allows the login address when there are no identities', async () => {
    setup({ identities: [] })
    await sendOk(draftMessage({ from: 'test@example.com' }))
    expect(submitter.sent[0].from).toBe('test@example.com')
  })

  it('rejects a bad recipient with its field', async () => {
    for (const field of ['to', 'cc', 'bcc']) {
      const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ [field]: 'maria@example.it, not an address' }) } })
      expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field })
    }
  })

  it('needs a whole From address', async () => {
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ from: '' }) } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'from' })
    expect(submitter.sent).toHaveLength(0)
  })

  it('needs a recipient', async () => {
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ to: '' }) } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'to' })
  })

  it('answers NOT_FOUND for a missing upload', async () => {
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ attachments: ['gone'] }) } })
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', field: 'attachments' })
  })

  it('answers TOO_LARGE over 40 MB encoded', async () => {
    const big = stubs.useUploads({}).add({ name: 'big.bin', type: '', data: new Uint8Array(30 * 1e6) })
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ attachments: [big.id] }) } })
    expect(res.status).toBe(413)
    expect(res.body.error.code).toBe('TOO_LARGE')
    expect(submitter.sent).toHaveLength(0)
  })
})

describe('discardDraft', () => {
  it('deletes the saved copy and the opened draft for good', async () => {
    const opened = await store.impl.appendMessage('INBOX.Drafts', new TextEncoder().encode('Subject: old\r\n\r\nold\r\n'), { flags: ['draft'] })
    const saved = await callRoute(saveDraft, draftRoute, { params: { id: 'd5' }, body: draftMessage() })
    // The opened draft is not this save's source, so the save left it alone.
    const folders = { drafts: 'INBOX.Drafts', sent: 'INBOX.Sent', trash: 'INBOX.Trash' }
    const n = await discardDraft(stubs.adapters.mailStore, folders, stubs.session, 'd5', { folder: 'INBOX.Drafts', uid: opened.uid })
    expect(n).toBe(2)
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
    expect(store.boxes['INBOX.Trash'].size).toBe(0)
    expect(store.log.filter(e => e[0] === 'expunge').map(e => e[2][0])).toEqual([saved.body.uid, opened.uid])
    expect(await discardDraft(stubs.adapters.mailStore, folders, stubs.session, 'd5')).toBe(0)
  })
})

describe('DELETE /api/drafts/:id', () => {
  it('deletes the saved copy for good and answers 204', async () => {
    const saved = await callRoute(saveDraft, draftRoute, { params: { id: 'd6' }, body: draftMessage() })
    const res = await callRoute(discardEndpoint, discardRoute, { params: { id: 'd6' } })
    expect(res.status).toBe(204)
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
    expect(store.boxes['INBOX.Trash'].size).toBe(0)
    expect(store.log.filter(e => e[0] === 'expunge')).toEqual([['expunge', 'INBOX.Drafts', [saved.body.uid]]])
  })

  it('also deletes the draft the user opened from Drafts', async () => {
    const opened = await store.impl.appendMessage('INBOX.Drafts', new TextEncoder().encode('Subject: old\r\n\r\nold\r\n'), { flags: ['draft'] })
    const res = await callRoute(discardEndpoint, discardRoute, { params: { id: 'd7' }, query: { folder: 'INBOX.Drafts', uid: opened.uid } })
    expect(res.status).toBe(204)
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
  })

  it('leaves other folders alone and answers 204 when there is nothing to delete', async () => {
    const msg = await store.impl.appendMessage('INBOX', new TextEncoder().encode('Subject: q\r\n\r\nq\r\n'), {})
    const res = await callRoute(discardEndpoint, discardRoute, { params: { id: 'd8' }, query: { folder: 'INBOX', uid: msg.uid } })
    expect(res.status).toBe(204)
    expect(store.boxes.INBOX.has(msg.uid)).toBe(true)
  })

  it('needs the X-Boomail header and a session', async () => {
    expect((await callRoute(discardEndpoint, discardRoute, { params: { id: 'd1' }, headers: { 'x-boomail': '0' } })).body.error.code).toBe('CSRF')
    expect((await callRoute(discardEndpoint, discardRoute, { params: { id: 'd1' }, session: null })).status).toBe(401)
  })
})

describe('POST /api/send recipient limit', () => {
  const many = (n, from = 0) => Array.from({ length: n }, (_, i) => `r${from + i}@example.com`).join(', ')

  it('counts To, Cc and Bcc per user and refuses past 200 an hour before sending', async () => {
    const ok = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ to: many(150), cc: many(30, 150), bcc: many(15, 180) }) } })
    expect(ok.status).toBe(200)
    expect(sendLimiter.used('test@example.com')).toBe(195)
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd2', message: draftMessage({ to: many(6, 500) }) } })
    expect(res.status).toBe(429)
    expect(res.body.error).toMatchObject({ code: 'RATE_LIMITED', field: 'to' })
    expect(res.body.error.message).toContain('You have 5 left')
    expect(res.body.error.message).toMatch(/in \d+ minutes?\./)
    expect(submitter.sent).toHaveLength(1)
    expect(store.boxes['INBOX.Sent'].size).toBe(1)
    expect((await callRoute(send, sendRoute, { body: { draftId: 'd3', message: draftMessage({ to: many(5, 500) }) } })).status).toBe(200)
  })

  it('counts a repeated address once', async () => {
    await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ to: 'a@example.com, A@example.com', cc: 'a@example.com' }) } })
    expect(sendLimiter.used('test@example.com')).toBe(1)
  })

  it('gives the count back when the mail server refuses the message', async () => {
    setup({ submitterOpts: { refuseRecipient: 'bo@example.com' } })
    const res = await callRoute(send, sendRoute, { body: { draftId: 'd1', message: draftMessage({ cc: 'bo@example.com' }) } })
    expect(res.body.error.code).toBe('RECIPIENT_REFUSED')
    expect(sendLimiter.used('test@example.com')).toBe(0)
  })
})

describe('draft copies (staging bug: draft stays in Drafts after discard)', () => {
  const enc = t => new TextEncoder().encode(`Subject: ${t}\r\n\r\n${t}\r\n`)
  const keys = folder => [...store.boxes[folder].keys()]

  it('(a) discard deletes a draft reopened from Drafts', async () => {
    const opened = await store.impl.appendMessage('INBOX.Drafts', enc('old'), { flags: ['draft', 'seen'] })
    const res = await callRoute(discardEndpoint, discardRoute, { params: { id: 'r1' }, query: { folder: 'INBOX.Drafts', uid: opened.uid } })
    expect(res.status).toBe(204)
    expect(keys('INBOX.Drafts')).toEqual([])
    expect(store.boxes['INBOX.Trash'].size).toBe(0)
  })

  it('(a) discard deletes a reopened \\Draft message in another folder, but never other mail', async () => {
    const draft = await store.impl.appendMessage('INBOX', enc('draft'), { flags: ['draft'] })
    const mail = await store.impl.appendMessage('INBOX', enc('mail'), { flags: ['seen'] })
    await callRoute(discardEndpoint, discardRoute, { params: { id: 'r2' }, query: { folder: 'INBOX', uid: draft.uid } })
    await callRoute(discardEndpoint, discardRoute, { params: { id: 'r3' }, query: { folder: 'INBOX', uid: mail.uid } })
    expect(keys('INBOX')).toEqual([mail.uid])
  })

  it('saving a reopened draft appends the new copy, then deletes the original, leaving one', async () => {
    const opened = await store.impl.appendMessage('INBOX.Drafts', enc('old'), { flags: ['draft', 'seen'] })
    const source = { folder: 'INBOX.Drafts', uid: opened.uid, mode: 'draft' }
    const a = await callRoute(saveDraft, draftRoute, { params: { id: 'r4' }, body: draftMessage({ source, body: 'one' }) })
    expect(keys('INBOX.Drafts')).toEqual([a.body.uid])
    const order = store.log.map(e => e[0])
    expect(order.lastIndexOf('append')).toBeLessThan(order.lastIndexOf('expunge'))
    const b = await callRoute(saveDraft, draftRoute, { params: { id: 'r4' }, body: draftMessage({ source, body: 'two' }) })
    expect(keys('INBOX.Drafts')).toEqual([b.body.uid])
    await callRoute(discardEndpoint, discardRoute, { params: { id: 'r4' }, query: { folder: 'INBOX.Drafts', uid: opened.uid } })
    expect(keys('INBOX.Drafts')).toEqual([])
  })

  it('(b) save several times, then discard: no copies are left', async () => {
    for (const t of ['one', 'two', 'three']) {
      await callRoute(saveDraft, draftRoute, { params: { id: 'r5' }, body: draftMessage({ body: t }) })
    }
    expect(store.boxes['INBOX.Drafts'].size).toBe(1)
    await callRoute(discardEndpoint, discardRoute, { params: { id: 'r5' } })
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
    expect(store.boxes['INBOX.Trash'].size).toBe(0)
  })

  it('(b) a copy that could not be deleted is tried again on the next save and on discard', async () => {
    await callRoute(saveDraft, draftRoute, { params: { id: 'r6' }, body: draftMessage({ body: 'one' }) })
    store.state.failExpunge = 1
    await callRoute(saveDraft, draftRoute, { params: { id: 'r6' }, body: draftMessage({ body: 'two' }) })
    expect(store.boxes['INBOX.Drafts'].size).toBe(2) // the server failed; nothing lost
    store.state.failExpunge = 1
    await callRoute(saveDraft, draftRoute, { params: { id: 'r6' }, body: draftMessage({ body: 'three' }) })
    expect(store.boxes['INBOX.Drafts'].size).toBe(2) // one of two old copies failed again
    await callRoute(discardEndpoint, discardRoute, { params: { id: 'r6' } })
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
  })

  it('send deletes every copy and the reopened draft', async () => {
    const opened = await store.impl.appendMessage('INBOX.Drafts', enc('old'), { flags: ['draft', 'seen'] })
    const source = { folder: 'INBOX.Drafts', uid: opened.uid, mode: 'draft' }
    store.state.failExpunge = 1
    await callRoute(saveDraft, draftRoute, { params: { id: 'r7' }, body: draftMessage({ source }) })
    expect(store.boxes['INBOX.Drafts'].size).toBe(2)
    const res = await callRoute(send, sendRoute, { body: { draftId: 'r7', message: draftMessage({ source }) } })
    expect(res.status).toBe(200)
    expect(store.boxes['INBOX.Drafts'].size).toBe(0)
  })
})
