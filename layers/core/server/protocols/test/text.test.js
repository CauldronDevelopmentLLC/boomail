import { describe, it, expect } from 'vitest'
import {
  encodeMailboxName, decodeMailboxName, decodeWords, headerText, parseInternalDate, formatInternalDate, parseHeaderDate
} from '../text.js'

describe('modified UTF-7', () => {
  it('encodes and decodes folder names', () => {
    const cases = [['INBOX', 'INBOX'], ['A&B', 'A&-B'], ['Grüße', 'Gr&APwA3w-e'], ['日本語', '&ZeVnLIqe-'], ['~peter/mail/台北', '~peter/mail/&U,BTFw-']]
    for (const [plain, wire] of cases) {
      expect(encodeMailboxName(plain)).toBe(wire)
      expect(decodeMailboxName(wire)).toBe(plain)
    }
    expect(decodeMailboxName('Gr&APw-&AN8-e')).toBe('Grüße')
  })
})

describe('encoded words', () => {
  it('decodes B and Q words and joins split characters', () => {
    expect(decodeWords('=?UTF-8?B?R3LDvMOfZQ==?=')).toBe('Grüße')
    expect(decodeWords('=?iso-8859-1?q?Ann_M=FCller?= <a@x>')).toBe('Ann Müller <a@x>')
    expect(decodeWords('=?UTF-8?B?w6Q=?= =?UTF-8?B?w7Y=?=')).toBe('äö')
    expect(decodeWords('=?UTF-8?Q?=C3?= =?UTF-8?Q?=A4?=')).toBe('ä')
    expect(decodeWords('plain =?UTF-8?Q?x?= text')).toBe('plain x text')
    expect(decodeWords('=?bogus-charset?Q?abc?=')).toBe('abc')
  })

  it('reads raw 8-bit header bytes', () => {
    expect(headerText(Buffer.from('Grüße'))).toBe('Grüße')
    expect(headerText(Buffer.from([0x47, 0x72, 0xfc, 0x65]))).toBe('Grüe')
    expect(headerText(null)).toBe('')
  })
})

describe('dates', () => {
  it('reads and writes INTERNALDATE', () => {
    expect(parseInternalDate('17-Jul-1996 02:44:25 -0700').toISOString()).toBe('1996-07-17T09:44:25.000Z')
    expect(parseInternalDate(' 3-Nov-2026 10:00:00 +0000').toISOString()).toBe('2026-11-03T10:00:00.000Z')
    expect(parseInternalDate('junk')).toBe(null)
    expect(formatInternalDate(new Date('2026-11-01T10:00:00Z'))).toBe('01-Nov-2026 10:00:00 +0000')
  })

  it('reads Date headers, broken ones too', () => {
    expect(parseHeaderDate('Sun, 01 Nov 2026 10:00:00 +0000 (UTC)').toISOString()).toBe('2026-11-01T10:00:00.000Z')
    expect(parseHeaderDate('1 Nov 2026 10:00:00 +0100').toISOString()).toBe('2026-11-01T09:00:00.000Z')
    expect(parseHeaderDate('not a date')).toBe(null)
    expect(parseHeaderDate(null)).toBe(null)
  })
})
