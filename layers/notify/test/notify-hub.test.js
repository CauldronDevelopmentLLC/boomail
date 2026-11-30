import { describe, it, expect, vi } from 'vitest'
import { stubAdapter } from '#shared/server-helpers.js'
import { MAIL_STORE } from '#shared/adapters.js'
import { createNotifyHub, notifyFromText } from '../server/utils/notify-hub.js'
import { watchableStore, summaryRow, parseFrames, tick } from './helpers.js'

function setup(opts) {
  const w = watchableStore(opts)
  const store = stubAdapter(MAIL_STORE, w.impl)
  const log = vi.fn()
  const hub = createNotifyHub({ log })
  return { ...w, store, hub, log }
}

const collector = () => {
  const frames = []
  const send = f => frames.push(f)
  return { send, frames, parsed: () => parseFrames(frames.join('')) }
}

describe('notifyFromText', () => {
  it('formats name and address', () => {
    expect(notifyFromText([{ name: 'Ann', address: 'ann@example.com' }])).toBe('Ann <ann@example.com>')
    expect(notifyFromText([{ name: '', address: 'ann@example.com' }])).toBe('ann@example.com')
    expect(notifyFromText([{ name: 'Ann', address: '' }])).toBe('Ann')
    expect(notifyFromText([])).toBe('')
  })
})

describe('notify hub', () => {
  it('shares one watcher between the tabs of a session', async () => {
    const t = setup()
    const a = collector(), b = collector()
    const offA = await t.hub.subscribe('s1', t.store, a.send)
    const offB = await t.hub.subscribe('s1', t.store, b.send)
    expect(t.state.watchCalls).toBe(1)
    expect(t.hub.subscribers('s1')).toBe(2)
    offA()
    expect(t.stops).toEqual([])
    offB()
    await tick()
    expect(t.stops).toEqual(['INBOX'])
    expect(t.hub.size).toBe(0)
  })

  it('keeps sessions apart', async () => {
    const t = setup()
    await t.hub.subscribe('s1', t.store, () => {})
    await t.hub.subscribe('s2', t.store, () => {})
    expect(t.state.watchCalls).toBe(2)
    expect(t.hub.size).toBe(2)
  })

  it('sends new and folder events for new mail', async () => {
    const t = setup({ counts: { total: 11, unseen: 3 }, rows: [summaryRow(42, { subject: 'Lunch' }), summaryRow(41)] })
    const c = collector()
    await t.hub.subscribe('s1', t.store, c.send)
    t.fire({ type: 'new', folder: 'INBOX', uids: [42, 41] })
    await tick()
    expect(c.parsed()).toEqual([
      { event: 'new', data: { folder: 'INBOX', uids: [41, 42], from: 'Ann Example <ann@example.com>', subject: 'Lunch' } },
      { event: 'folder', data: { path: 'INBOX', total: 11, unseen: 3 } }
    ])
  })

  it('sends empty from and subject when the row is gone', async () => {
    const t = setup({ rows: [] })
    const c = collector()
    await t.hub.subscribe('s1', t.store, c.send)
    t.fire({ type: 'new', folder: 'INBOX', uids: [7] })
    await tick()
    expect(c.parsed()[0]).toEqual({ event: 'new', data: { folder: 'INBOX', uids: [7], from: '', subject: '' } })
  })

  it('sends expunged and folder events', async () => {
    const t = setup({ counts: { total: 9, unseen: 1 } })
    const c = collector()
    await t.hub.subscribe('s1', t.store, c.send)
    t.fire({ type: 'expunged', folder: 'INBOX', uids: [5] })
    await tick()
    expect(c.parsed()).toEqual([
      { event: 'expunged', data: { folder: 'INBOX', uids: [5] } },
      { event: 'folder', data: { path: 'INBOX', total: 9, unseen: 1 } }
    ])
  })

  it('sends only counts for flag changes', async () => {
    const t = setup({ counts: { total: 9, unseen: 0 } })
    const c = collector()
    await t.hub.subscribe('s1', t.store, c.send)
    t.fire({ type: 'flags', folder: 'INBOX', uids: [5] })
    await tick()
    expect(c.parsed()).toEqual([{ event: 'folder', data: { path: 'INBOX', total: 9, unseen: 0 } }])
  })

  it('logs a failed change and keeps going', async () => {
    const t = setup()
    const c = collector()
    await t.hub.subscribe('s1', t.store, c.send)
    const status = t.impl.status
    t.impl.status = async () => { throw new Error('gone') }
    t.fire({ type: 'flags', folder: 'INBOX', uids: [1] })
    await tick()
    expect(t.log).toHaveBeenCalled()
    t.impl.status = status
    t.fire({ type: 'flags', folder: 'INBOX', uids: [1] })
    await tick()
    expect(c.parsed()).toHaveLength(1)
  })

  it('retries the watch on the next stream after a failure', async () => {
    const t = setup()
    t.state.failWatch = true
    const off = await t.hub.subscribe('s1', t.store, () => {})
    expect(t.log).toHaveBeenCalledWith('watch failed', expect.any(Error))
    expect(t.hub.size).toBe(0)
    off()
    t.state.failWatch = false
    await t.hub.subscribe('s1', t.store, () => {})
    expect(t.state.watchCalls).toBe(2)
    expect(t.listeners).toHaveLength(1)
  })
})
