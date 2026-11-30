import { describe, it, expect } from 'vitest'
import { callRoute, callStreamRoute, setServerStubs, parseFrame } from './contract.js'
import { byId } from '../shared/api/index.js'

const tree = { delimiter: '.', folders: [
  { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false }
] }

describe('callRoute', () => {
  it('runs a route on the stub helpers and checks its output', async () => {
    setServerStubs({ mailStore: { listFolders: async () => tree } })
    const handler = defineApiRoute(byId['folders.list'], ({ event, query }) => useMailStore(event).listFolders(query))
    const res = await callRoute(byId['folders.list'], handler, { query: { sizes: 1 } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(tree)
  })
  it('passes path params and the session', async () => {
    const handler = defineApiRoute(byId['compose.removeUpload'], ({ params, session }) => {
      expect(params.id).toBe('abc')
      expect(session.user).toBe('x@y.co')
    })
    const res = await callRoute(byId['compose.removeUpload'], handler, {
      params: { id: 'abc' }, session: { id: 's', user: 'x@y.co', createdAt: 0, lastSeen: 0 }
    })
    expect(res.status).toBe(204)
  })
  it('returns errors as the error body', async () => {
    const handler = defineApiRoute(byId['folders.list'], () => ({}))
    expect((await callRoute(byId['folders.list'], handler, { session: null })).body.error.code).toBe('AUTH_REQUIRED')
    const r = await callRoute(byId['mail.actions'], defineApiRoute(byId['mail.actions'], () => null), {
      body: { folder: 'INBOX', uids: [1], action: 'seen' }, headers: { 'x-boomail': '0' }
    })
    expect(r.status).toBe(403)
  })
  it('refuses requests the UI would never send', async () => {
    await expect(callRoute(byId['mail.list'], () => null, { query: {} })).rejects.toThrow(/query/)
  })
  it('fails when a route breaks its contract', async () => {
    const raw = defineEventHandler(() => ({ delimiter: '.', folders: 'nope' }))
    await expect(callRoute(byId['folders.list'], raw)).rejects.toThrow(/response does not match/)
  })
})

describe('callStreamRoute', () => {
  const chat = byId['ai.chat']
  const body = { chatId: 'c1', text: 'Hi' }

  it('collects checked events from a stream route', async () => {
    setServerStubs()
    const handler = defineStreamRoute(chat, async ({ body: b, session, emit, signal }) => {
      await new Promise(r => setTimeout(r, 20))
      expect(signal.aborted).toBe(false)
      expect(b.action).toBe('send')
      expect(session.user).toBe('test@example.com')
      emit('text', { delta: 'Hello ' })
      emit('text', { delta: 'there.' })
      emit('done', { model: 'meta/muse-ember', effort: 'medium', promptTokens: 10, completionTokens: 2, cost: null, toolCalls: 0, refs: [] })
    })
    const res = await callStreamRoute(chat, handler, { body })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/)
    expect(res.events.map(e => e.event)).toEqual(['text', 'text', 'done'])
    expect(res.events[1].data).toEqual({ delta: 'there.' })
  })
  it('answers request errors as JSON before the stream', async () => {
    const handler = defineStreamRoute(chat, () => { throw new Error('not reached') })
    const r = await callStreamRoute(chat, handler, { body, headers: { 'x-boomail': '0' } })
    expect(r.status).toBe(403)
    expect(r.body.error.code).toBe('CSRF')
    expect((await callStreamRoute(chat, handler, { body, session: null })).body.error.code).toBe('AUTH_REQUIRED')
    expect((await callStreamRoute(chat, handler, { body: { chatId: '' }, raw: true })).body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'chatId' })
  })
  it('sends a thrown error as an error event', async () => {
    const { BoomailError } = await import('../shared/errors.js')
    const handler = defineStreamRoute(chat, async ({ emit }) => {
      emit('text', { delta: 'x' })
      throw new BoomailError('AI_CREDIT', 'Out of OpenRouter credit.')
    })
    const r = await callStreamRoute(chat, handler, { body })
    expect(r.events).toEqual([{ event: 'text', data: { delta: 'x' } }, { event: 'error', data: { code: 'AI_CREDIT', message: 'Out of OpenRouter credit.' } }])
  })
  it('turns a bad event into an INTERNAL error event', async () => {
    const handler = defineStreamRoute(chat, async ({ emit }) => { emit('text', { delta: '' }) })
    const r = await callStreamRoute(chat, handler, { body })
    expect(r.events).toEqual([{ event: 'error', data: { code: 'INTERNAL', message: 'Something went wrong.' } }])
  })
  it('aborts the signal with reason closed when the client closes the request', async () => {
    let signal, sentAfter
    const finished = new Promise(resolve => {
      const handler = defineStreamRoute(chat, async ({ emit, signal: sg }) => {
        signal = sg
        emit('text', { delta: 'one' })
        emit('text', { delta: 'two' })
        await new Promise(r => sg.addEventListener('abort', r))
        sentAfter = emit('text', { delta: 'late' })
        resolve()
      })
      callStreamRoute(chat, handler, { body, stopAfter: 2 }).then(r => expect(r.events).toHaveLength(2))
    })
    await finished
    expect(signal.aborted).toBe(true)
    expect(signal.reason).toBe('closed')
    expect(sentAfter).toBe(false)
  })
  it('parses frames', () => {
    expect(parseFrame('event: text\ndata: {"delta":"a"}')).toEqual({ event: 'text', data: { delta: 'a' } })
    expect(parseFrame(': ping')).toBe(null)
  })
  it('stubs onSessionEnd and the AI store', async () => {
    const stubs = setServerStubs({ ai: { key: 'sk-or-v1-0000abcd', files: { 'memory.md': '## Writing style\nShort.' } } })
    const ended = []
    const off = onSessionEnd(stubs.session, r => ended.push(r))
    onSessionEnd(stubs.session, r => ended.push(`2:${r}`))
    off()
    expect(stubs.endSession('expired')).toBe(1)
    expect(stubs.endSession('expired')).toBe(0)
    expect(ended).toEqual(['2:expired'])
    const ai = useAiStore({ context: {} })
    expect(await ai.keyInfo()).toMatchObject({ set: true, last4: 'abcd' })
    expect((await ai.read('user')).text).toMatch(/Short/)
  })
})
