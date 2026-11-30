// Unit tests for the address parser, identity match, size math and autosave.

import { describe, it, expect, vi } from 'vitest'
import { reactive } from 'vue'
import { createPluginStubs, apiError } from '#shared/plugins.js'
import { parseAddresses, findIdentity, checkFrom } from '../../server/lib/message.js'
import { MAX_BYTES, base64Size, utf8Size, messageSize, formatSize } from '../../stores/drafts-size.js'
import { createDraftSaver, AUTOSAVE_MS } from '../../stores/drafts.js'
import { expand } from '#shared/prefs/identities.js'
import { IDENTITIES as SECTION, draftMessage } from './fixtures.js'

const IDENTITIES = expand(SECTION)

describe('parseAddresses', () => {
  it('reads names, quotes and plain addresses', () => {
    expect(parseAddresses('Maria Rossi <maria@example.it>, "Doe, Bo" <bo@example.com>,  cy@example.org ,', 'to')).toEqual([
      { name: 'Maria Rossi', address: 'maria@example.it' },
      { name: 'Doe, Bo', address: 'bo@example.com' },
      { name: '', address: 'cy@example.org' }
    ])
  })

  it('returns nothing for empty text', () => {
    expect(parseAddresses('', 'cc')).toEqual([])
    expect(parseAddresses(' , ', 'cc')).toEqual([])
  })

  it('names the field of a bad entry', () => {
    expect(() => parseAddresses('ok@example.com, nope', 'bcc')).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'bcc' }))
    expect(() => parseAddresses('Bo <bo@>', 'to')).toThrow(expect.objectContaining({ field: 'to' }))
  })
})

describe('findIdentity and checkFrom', () => {
  it('matches exact entries first, then wildcards', () => {
    expect(findIdentity(IDENTITIES, 'Jo@labs.example')).toEqual(IDENTITIES[0])
    expect(findIdentity(IDENTITIES, 'quotes@jo.example.com')).toEqual(IDENTITIES[1])
    expect(findIdentity(IDENTITIES, 'quotes@sub.jo.example.com')).toBe(null)
    expect(findIdentity(IDENTITIES, 'x@example.com')).toBe(null)
  })

  it('refuses an address the user does not own', () => {
    expect(() => checkFrom(IDENTITIES, 'x@else.org', 'test@example.com')).toThrow(expect.objectContaining({ code: 'BAD_REQUEST', field: 'from' }))
    expect(checkFrom([], 'Test@example.com', 'test@example.com').email).toBe('Test@example.com')
    expect(() => checkFrom([], 'x@example.com', 'test@example.com')).toThrow()
  })
})

describe('size math', () => {
  it('counts base64 with line breaks', () => {
    expect(base64Size(0)).toBe(0)
    expect(base64Size(57)).toBe(78) // one full 76-char line plus CRLF
    expect(base64Size(3e6) / 3e6).toBeCloseTo(1.37, 2)
  })

  it('counts UTF-8 bytes', () => {
    expect(utf8Size('abc')).toBe(3)
    expect(utf8Size('é€😀')).toBe(2 + 3 + 4)
  })

  it('puts 29 MB of files just under the 40 MB limit and 30 MB over', () => {
    expect(messageSize('Hi', [29e6])).toBeLessThan(MAX_BYTES)
    expect(messageSize('Hi', [30e6])).toBeGreaterThan(MAX_BYTES)
    expect(messageSize('héllo')).toBeGreaterThan(messageSize('hello'))
  })

  it('formats sizes', () => {
    expect(formatSize(MAX_BYTES)).toBe('40 MB')
    expect(formatSize(9.8 * 1024000)).toBe('9.8 MB')
    expect(formatSize(340 * 1024)).toBe('340 KB')
    expect(formatSize(12)).toBe('12 B')
  })
})

describe('createDraftSaver', () => {
  function setup(saveDraft) {
    const stubs = createPluginStubs({ reactive, api: { 'compose.saveDraft': saveDraft } })
    let n = 0
    const timers = { setInterval: vi.fn(() => ++n), clearInterval: vi.fn() }
    const draft = draftMessage()
    const saver = createDraftSaver({ api: stubs.$api, draftId: 'd1', read: () => draft, timers })
    return { stubs, saver, timers, draft }
  }
  const ok = () => ({ folder: 'INBOX.Drafts', uid: 7, savedAt: '2026-11-15T10:51:00Z' })

  it('checks every 30 s and saves only when something changed', async () => {
    const save = vi.fn(ok)
    const { saver, timers, stubs } = setup(save)
    saver.start()
    saver.start()
    expect(timers.setInterval).toHaveBeenCalledTimes(1)
    expect(timers.setInterval.mock.calls[0][1]).toBe(AUTOSAVE_MS)
    await saver.tick()
    expect(save).not.toHaveBeenCalled()
    saver.touch()
    expect(saver.state.dirty).toBe(true)
    await saver.tick()
    expect(save).toHaveBeenCalledTimes(1)
    expect(stubs.calls[0].args[0]).toEqual({ id: 'd1' })
    expect(saver.state).toMatchObject({ status: 'saved', dirty: false, folder: 'INBOX.Drafts', uid: 7, savedAt: '2026-11-15T10:51:00Z' })
    await saver.tick()
    expect(save).toHaveBeenCalledTimes(1)
    saver.stop()
    expect(timers.clearInterval).toHaveBeenCalledWith(1)
  })

  it('runs one save at a time and stays dirty for changes made during a save', async () => {
    let release
    const save = vi.fn(() => new Promise(r => { release = () => r(ok()) }))
    const { saver } = setup(save)
    saver.touch()
    const first = saver.saveNow()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    saver.touch()
    await saver.tick() // a save is running: skip
    expect(save).toHaveBeenCalledTimes(1)
    release()
    await first
    expect(saver.state.dirty).toBe(true)
    const second = saver.saveNow()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    release()
    await second
    expect(saver.state.dirty).toBe(false)
  })

  it('reports a failed save and tries again later', async () => {
    const save = vi.fn().mockRejectedValueOnce(apiError('MAIL_SERVER', 'IMAP is down.')).mockImplementation(ok)
    const { saver } = setup(save)
    saver.touch()
    await saver.tick()
    expect(saver.state).toMatchObject({ status: 'error', error: 'IMAP is down.', dirty: true })
    await saver.tick()
    expect(saver.state.status).toBe('saved')
  })
})
