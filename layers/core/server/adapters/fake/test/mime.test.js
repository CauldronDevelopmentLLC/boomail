import { describe, it, expect } from 'vitest'
import { parseParams, parseAddresses, decodeWords, decodeCharset, baseSubject, findPart, parseMime } from '../mime.js'

describe('fake MIME helpers', () => {
  it('reads RFC 2231 and quoted parameters', () => {
    expect(parseParams(`attachment; filename*=utf-8''r%C3%A9sum%C3%A9%20%E2%80%94%20Leo.txt`))
      .toEqual({ value: 'attachment', params: { filename: 'résumé — Leo.txt' } })
    expect(parseParams('text/plain; charset="UTF-8"; name="a; b.txt"').params).toEqual({ charset: 'UTF-8', name: 'a; b.txt' })
    expect(parseParams(`x/y; name*0*=utf-8''%C3%A9t; name*1="e.txt"`).params.name).toBe('éte.txt')
  })

  it('decodes windows-1252 by hand and falls back to it', () => {
    expect(decodeCharset('\x93hi\x94 \x80', 'windows-1252')).toBe('“hi” €')
    expect(decodeCharset('caf\xe9', 'x-nope')).toBe('café')
    expect(decodeWords('=?ISO-8859-1?Q?caf=E9?= =?utf-8?B?4pyT?=')).toBe('café✓')
  })

  it('parses odd address lists', () => {
    expect(parseAddresses('Team: a@x.com, "B, C" <b@x.com>;, d@x.com')).toEqual([
      { name: '', address: 'a@x.com' }, { name: 'B, C', address: 'b@x.com' }, { name: '', address: 'd@x.com' }
    ])
    expect(parseAddresses('<only@x.com>')).toEqual([{ name: '', address: 'only@x.com' }])
    expect(parseAddresses('')).toEqual([])
  })

  it('finds base subjects', () => {
    expect(baseSubject('Re: FWD: [list] Re[2]: Hello (fwd)')).toBe('hello')
    expect(baseSubject('[only]')).toBe('[only]')
  })

  it('numbers nested parts like IMAP', () => {
    const raw = 'Content-Type: multipart/mixed; boundary=a\r\n\r\n--a\r\n\r\none\r\n--a\r\nContent-Type: multipart/alternative; boundary=b\r\n\r\n--b\r\n\r\ntwo-one\r\n--b\r\n\r\ntwo-two\r\n--b--\r\n--a--\r\n'
    const root = parseMime(raw)
    const body = n => raw.slice(n.bodyStart, n.end)
    expect(body(findPart(root, '1'))).toBe('one')
    expect(body(findPart(root, '2.2'))).toBe('two-two')
    expect(findPart(root, '3')).toBe(null)
    expect(findPart(root, '1.1')).toBe(null)
  })
})
