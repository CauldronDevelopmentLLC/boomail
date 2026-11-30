import { describe, it, expect } from 'vitest'
import {
  visibleFolders, parentPaths, folderIcon, folderCount, toggleCollapsed, listColumns, isThreaded, setThreaded,
  addressText, sizeText, listDate, listDateTitle, targetOptions
} from '../../lib/list/format.js'
import { TREE } from './fixtures.js'

describe('folder helpers', () => {
  it('hides the children of collapsed folders, at any depth', () => {
    const paths = visibleFolders(TREE.folders, ['Lists']).map(f => f.path)
    expect(paths).not.toContain('Lists.FSB')
    expect(paths).toContain('Lists')
    const deep = [...TREE.folders, { ...TREE.folders[6], path: 'Lists.FSB.Old', name: 'Old', parent: 'Lists.FSB', level: 2 }]
    expect(visibleFolders(deep, ['Lists']).map(f => f.path)).not.toContain('Lists.FSB.Old')
    expect(visibleFolders(deep, ['Lists.FSB']).map(f => f.path)).toContain('Lists.FSB')
    expect(visibleFolders(TREE.folders, [])).toHaveLength(TREE.folders.length)
  })

  it('keeps the given order', () => {
    expect(visibleFolders(TREE.folders).slice(0, 5).map(f => f.role)).toEqual(['inbox', 'drafts', 'sent', 'trash', 'spam'])
  })

  it('finds parents and icons', () => {
    const p = parentPaths(TREE.folders)
    expect([...p].sort()).toEqual(['INBOX', 'Lists'])
    expect(folderIcon(TREE.folders[0], true)).toBe('inbox')
    expect(folderIcon(TREE.folders[3])).toBe('trash')
    expect(folderIcon(TREE.folders[5], true)).toBe('folderGroup')
    expect(folderIcon(TREE.folders[8])).toBe('folder')
  })

  it('shows counts by the folders prefs', () => {
    const inbox = TREE.folders[0], fsb = TREE.folders[6], biz = TREE.folders[9]
    expect(folderCount(inbox)).toEqual({ unseen: 3, total: null })
    expect(folderCount(biz)).toBe(null)
    expect(folderCount(biz, { unseenType: 'both' })).toEqual({ unseen: 0, total: 7 })
    expect(folderCount(fsb, { unseenNotify: 'inbox' })).toBe(null)
    expect(folderCount(inbox, { unseenNotify: 'inbox' })).toEqual({ unseen: 3, total: null })
    expect(folderCount(inbox, { unseenNotify: 'none' })).toBe(null)
  })

  it('toggles a collapsed path', () => {
    expect(toggleCollapsed([], 'Lists')).toEqual(['Lists'])
    expect(toggleCollapsed(['Lists', 'INBOX'], 'Lists')).toEqual(['INBOX'])
  })

  it('builds move targets without the current folder', () => {
    const items = targetOptions(TREE.folders, 'INBOX')
    expect(items.find(i => i.value === 'INBOX')).toBeUndefined()
    expect(items).toHaveLength(TREE.folders.length - 1)
    expect(items.find(i => i.value === 'Lists').disabled).toBe(true)
    expect(items.find(i => i.value === 'Lists.FSB')).toEqual({ value: 'Lists.FSB', label: '\u00a0\u00a0FSB', disabled: false })
  })
})

describe('list helpers', () => {
  it('takes columns from prefs in order, once each, known names only', () => {
    expect(listColumns({ columns: ['subject', 'from', 'subject', 'bogus', 'date'] })).toEqual(['subject', 'from', 'date'])
    expect(listColumns({})).toEqual(['flags', 'from', 'date', 'subject', 'size'])
  })

  it('threads per folder', () => {
    const p = { threadFolders: ['INBOX'] }
    expect(isThreaded(p, 'INBOX')).toBe(true)
    expect(isThreaded(p, 'Biz')).toBe(false)
    expect(setThreaded(p, 'Biz', true).threadFolders).toEqual(['INBOX', 'Biz'])
    expect(setThreaded(p, 'INBOX', false).threadFolders).toEqual([])
    expect(setThreaded(p, 'INBOX', true).threadFolders).toEqual(['INBOX'])
  })

  it('formats addresses and sizes', () => {
    expect(addressText([{ name: 'Ann', address: 'a@x' }, { name: '', address: 'b@x' }])).toBe('Ann, b@x')
    expect(addressText([])).toBe('')
    expect(sizeText(512)).toBe('512 B')
    expect(sizeText(212 * 1024)).toBe('212 KB')
    expect(sizeText(1.4 * 1024 * 1024)).toBe('1.4 MB')
  })

  it('always shows the month, day and year in the user timezone', () => {
    const tz = { timezone: 'America/Los_Angeles' }
    // Today, this week, this year and older all look the same.
    expect(listDate('2026-11-16T18:42:00Z', tz)).toBe('Nov 16, 2026')
    expect(listDate('2026-11-13T18:00:00Z', tz)).toBe('Nov 13, 2026')
    expect(listDate('2026-01-02T18:00:00Z', tz)).toBe('Jan 2, 2026')
    expect(listDate('2019-07-04T18:00:00Z', tz)).toBe('Jul 4, 2019')
    // Early on Nov 16 UTC is still Nov 15 in Los Angeles.
    expect(listDate('2026-11-16T02:00:00Z', tz)).toBe('Nov 15, 2026')
    expect(listDate('2026-11-16T02:00:00Z', { timezone: 'UTC' })).toBe('Nov 16, 2026')
    // Other display prefs do not change the list.
    expect(listDate('2026-11-01T18:00:00Z', { ...tz, dateFormat: 'ymd', hour24: true })).toBe('Nov 1, 2026')
    expect(listDate('not a date', tz)).toBe('')
    expect(listDate('2026-11-15T18:42:00Z', { timezone: 'Not/AZone' })).toMatch(/^Nov 1[56], 2026$/)
  })

  it('gives the full date and time for the tooltip', () => {
    expect(listDateTitle('2026-11-16T18:42:00Z', { timezone: 'America/Los_Angeles' })).toBe('Mon, Nov 16, 2026, 10:42 AM PST')
    expect(listDateTitle('2026-11-16T18:42:00Z', { timezone: 'UTC', hour24: true })).toBe('Mon, Nov 16, 2026, 18:42 UTC')
    expect(listDateTitle('nope')).toBe('')
  })

})
