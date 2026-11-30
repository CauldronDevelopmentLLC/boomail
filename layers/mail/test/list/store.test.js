import { describe, it, expect, beforeEach } from 'vitest'
import { listFor, isFresh, requestKey, markStale, patchFlags, removeMessages, clearMailList, mailList, FRESH_MS } from '../../stores/list.js'
import { clearStores } from '#layers/core/stores/reset.js'
import { row } from './fixtures.js'

describe('mail list store', () => {
  beforeEach(() => clearMailList())

  it('keeps one state per folder', () => {
    listFor('INBOX').page = 3
    expect(listFor('INBOX').page).toBe(3)
    expect(listFor('Biz').page).toBe(1)
  })

  it('is fresh only for the same key, counts and time', () => {
    const st = listFor('INBOX')
    const key = requestKey({ sort: 'date', dir: 'desc', thread: false, page: 1, size: 50 })
    expect(isFresh(st, key, null)).toBe(false)
    Object.assign(st, { key, loadedAt: 1000, counts: { total: 5, unseen: 1 } })
    expect(isFresh(st, key, { total: 5, unseen: 1 }, 2000)).toBe(true)
    expect(isFresh(st, key, { total: 6, unseen: 1 }, 2000)).toBe(false)
    expect(isFresh(st, requestKey({ sort: 'size', dir: 'desc', thread: false, page: 1, size: 50 }), null, 2000)).toBe(false)
    expect(isFresh(st, key, null, 1000 + FRESH_MS)).toBe(false)
    markStale('INBOX')
    expect(isFresh(st, key, null, 2000)).toBe(false)
  })

  it('patches and removes cached rows', () => {
    const st = listFor('INBOX')
    st.messages = [row(1), row(2)]
    st.total = 2
    st.selected = [1, 2]
    patchFlags('INBOX', 2, { flagged: true })
    expect(st.messages[1].flags.flagged).toBe(true)
    removeMessages('INBOX', [1])
    expect(st.messages.map(m => m.uid)).toEqual([2])
    expect(st.selected).toEqual([2])
    expect(st.total).toBe(1)
    patchFlags('Nope', 1, {})
    removeMessages('Nope', [1])
  })

  it('clears on sign out', () => {
    listFor('INBOX').page = 2
    clearStores()
    expect(mailList.folders).toEqual({})
  })
})
