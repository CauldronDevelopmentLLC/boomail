import { describe, it, expect } from 'vitest'
import { timeZones, zoneLabel, zoneOptions, loadZoneCities, dateExample, columnRows } from '../format.js'
import { LANGUAGES } from '#shared/prefs/display.js'
import { mergeSection, errorKey } from '../mixins/prefsPanel.js'

describe('format helpers', () => {
  it('list time zones with UTC and the current value', () => {
    const z = timeZones('Mars/Olympus')
    expect(z[0]).toBe('Mars/Olympus')
    expect(z).toContain('UTC')
    expect(z).toContain('America/Los_Angeles')
    expect(timeZones('America/Los_Angeles').filter(x => x === 'America/Los_Angeles')).toHaveLength(1)
  })
  it('format the sample date', () => {
    expect(dateExample('mdy')).toBe('11/15/2026')
    expect(dateExample('dmy')).toBe('15/11/2026')
    expect(dateExample('ymd')).toBe('2026-11-15')
    expect(dateExample('locale')).toBeTypeOf('string')
  })
  it('order columns: shown first, then the rest', () => {
    expect(columnRows(['a', 'b', 'c', 'd'], ['c', 'a', 'x'])).toEqual([
      { id: 'c', shown: true }, { id: 'a', shown: true }, { id: 'b', shown: false }, { id: 'd', shown: false }
    ])
  })
})

describe('prefsPanel helpers', () => {
  it('merge an object into the stored section and replace arrays', () => {
    expect(mergeSection({ a: 1, theme: 'x' }, { a: 2 })).toEqual({ a: 2, theme: 'x' })
    expect(mergeSection([1], [2, 3])).toEqual([2, 3])
    // An old array-shaped section is replaced, not merged.
    expect(mergeSection([{ email: 'a@b.co' }], { name: 'A', addresses: [] })).toEqual({ name: 'A', addresses: [] })
  })
  it('name error fields with the section first', () => {
    expect(errorKey('identities', '[0].email')).toBe('identities[0].email')
    expect(errorKey('identities', 'identities[0].email')).toBe('identities[0].email')
    expect(errorKey('display', 'pageSize')).toBe('display.pageSize')
  })
})

describe('time zone labels', () => {
  const when = new Date(Date.UTC(2026, 10, 15))
  it('show the city and the zone name in the UI language', async () => {
    const de = await loadZoneCities('de')
    expect(zoneLabel('Asia/Tbilisi', { tag: 'de', cities: de, when })).toBe('Tiflis (Georgische Normalzeit)')
    const zh = await loadZoneCities('zh')
    expect(zoneLabel('America/Los_Angeles', { tag: 'zh', cities: zh, when })).toBe('洛杉矶（北美太平洋时间）')
    const en = await loadZoneCities('en')
    expect(zoneLabel('America/Los_Angeles', { tag: 'en', cities: en, when })).toBe('Los Angeles (Pacific Time)')
  })

  it('fall back to the city in the zone id, and show UTC and Etc zones without a city', () => {
    expect(zoneLabel('America/Port_of_Spain', { tag: 'en', cities: {}, when })).toMatch(/^Port of Spain/)
    expect(zoneLabel('UTC', { tag: 'de', when })).toBe('UTC')
    expect(zoneLabel('Etc/GMT+5', { tag: 'en', when })).toBe('GMT-05:00')
    expect(zoneLabel('Mars/Olympus', { tag: 'en', when })).toBe('Olympus')
  })

  it('sort by label in the language, UTC first', async () => {
    const opts = zoneOptions(['Europe/Berlin', 'UTC', 'America/Los_Angeles', 'Asia/Tbilisi'], { tag: 'en', cities: await loadZoneCities('en'), when })
    expect(opts.map(o => o.value)).toEqual(['UTC', 'Europe/Berlin', 'America/Los_Angeles', 'Asia/Tbilisi'])
  })

  it('have a cities file for every language', async () => {
    for (const lang of LANGUAGES) expect(Object.keys(await loadZoneCities(lang)).length, lang).toBeGreaterThan(50)
  })
})
