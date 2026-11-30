import { describe, it, expect } from 'vitest'
import { addressText, formatDate, formatDateTitle, formatSize } from '../lib/format.js'

describe('format', () => {
  it('addressText prefers names', () => {
    expect(addressText([{ name: 'Ann', address: 'a@x' }, { name: '', address: 'b@x' }])).toBe('Ann, b@x')
    expect(addressText([])).toBe('')
  })

  it('formatSize', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(3500)).toBe('3.4 KB')
    expect(formatSize(12 * 1024 * 1024)).toBe('12 MB')
  })

  it('formatDate shows the day in the user time zone', () => {
    expect(formatDate('2026-11-16T10:05:00Z', { timezone: 'UTC' })).toBe('Nov 16, 2026')
    expect(formatDate('2026-11-16T03:05:00Z', { timezone: 'America/Los_Angeles' })).toBe('Nov 15, 2026')
    expect(formatDate('2026-11-16T10:05:00Z', { timezone: 'Not/AZone' })).toMatch(/^Nov 1[56], 2026$/)
    expect(formatDate('bad', {})).toBe('')
  })

  it('formatDateTitle gives the full date and time', () => {
    expect(formatDateTitle('2026-11-16T10:05:00Z', { timezone: 'UTC', hour24: true })).toBe('Mon, Nov 16, 2026, 10:05 UTC')
    expect(formatDateTitle('2026-11-16T10:05:00Z', { timezone: 'UTC' })).toBe('Mon, Nov 16, 2026, 10:05 AM UTC')
  })
})
