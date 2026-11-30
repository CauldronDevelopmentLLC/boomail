import { describe, it, expect } from 'vitest'
import { ResponseReader, Parser, encodeParts, astr, quoted, lit, str } from '../tokenizer.js'

const CRLF = '\r\n'

function readAll(chunks) {
  const out = []
  const r = new ResponseReader(b => out.push(Buffer.from(b)))
  for (const c of chunks) r.push(Buffer.from(c))
  return out.map(b => b.toString('latin1'))
}

const sample = [
  '* OK [CAPABILITY IMAP4rev1 LITERAL+] Dovecot ready.',
  '* 12 FETCH (UID 7 FLAGS (\\Seen) BODY[] {11}' + CRLF + 'Hi\r\nthere\r\n)',
  '* 13 FETCH (UID 8 BODY[HEADER.FIELDS (FROM)] {0}' + CRLF + ' ENVELOPE (NIL {3+}' + CRLF + 'a b NIL NIL NIL NIL NIL NIL NIL NIL))',
  'A1 OK Fetch completed.'
].join(CRLF) + CRLF

describe('ResponseReader', () => {
  it('cuts lines with literals into whole responses', () => {
    const out = readAll([sample])
    expect(out).toHaveLength(4)
    expect(out[1]).toBe('* 12 FETCH (UID 7 FLAGS (\\Seen) BODY[] {11}\r\nHi\r\nthere\r\n)')
  })

  it('gives the same result when split at every byte offset', () => {
    const whole = readAll([sample])
    for (let k = 1; k < sample.length; k++) {
      expect(readAll([sample.slice(0, k), sample.slice(k)]), `split at ${k}`).toEqual(whole)
    }
  })

  it('gives the same result one byte at a time', () => {
    expect(readAll(sample.split(''))).toEqual(readAll([sample]))
  })

  it('reads a big literal sent in many chunks', () => {
    const body = 'x'.repeat(200000)
    const text = `* 1 FETCH (BODY[] {${body.length}}\r\n${body})\r\nA2 OK done\r\n`
    const chunks = []
    for (let i = 0; i < text.length; i += 1000) chunks.push(text.slice(i, i + 1000))
    const out = readAll(chunks)
    expect(out).toHaveLength(2)
    expect(out[0].length).toBe(text.indexOf(')\r\nA2') + 1)
  })
})

describe('Parser', () => {
  it('reads atoms, NIL, quoted strings, literals and lists', () => {
    const p = new Parser(Buffer.from('ATOM NIL "a \\"q\\" \\\\ b" {5}\r\nhello (1 (2 "x") NIL) \\Seen'))
    expect(p.token()).toBe('ATOM')
    expect(p.token()).toBe(null)
    expect(p.token()).toBe('a "q" \\ b')
    const l = p.token()
    expect(Buffer.isBuffer(l) && l.toString()).toBe('hello')
    expect(p.token()).toEqual(['1', ['2', 'x'], null])
    expect(p.token()).toBe('\\Seen')
    expect(p.done).toBe(true)
  })

  it('keeps section brackets in an atom', () => {
    const p = new Parser(Buffer.from('BODY[HEADER.FIELDS (FROM TO)]<0> BODY[] {2+}\r\nok'))
    expect(p.token()).toBe('BODY[HEADER.FIELDS (FROM TO)]<0>')
    expect(p.token()).toBe('BODY[]')
    expect(str(p.token())).toBe('ok')
  })

  it('reads a response code and the text after it', () => {
    const p = new Parser(Buffer.from('[COPYUID 38505 304,319:320 3956:3958] Done "odd text'))
    expect(p.code()).toEqual(['COPYUID', '38505', '304,319:320', '3956:3958'])
    expect(p.rest()).toBe('Done "odd text')
  })

  it('reads UTF-8 in quoted strings', () => {
    expect(new Parser(Buffer.from('"Grüße"')).token()).toBe('Grüße')
  })
})

describe('encodeParts', () => {
  const text = segs => segs.map(s => s.toString()).join('|')

  it('writes atoms, quoted strings and literals', () => {
    expect(text(encodeParts(['A1', 'LOGIN', astr('ann@example.com'), astr('p a"s')]))).toBe('A1 LOGIN ann@example.com "p a\\"s"\r\n')
    expect(text(encodeParts(['A1', 'X', astr('NIL'), astr('')]))).toBe('A1 X "NIL" ""\r\n')
    expect(text(encodeParts(['A2', 'SEARCH', quoted('Grüße')]))).toBe('A2 SEARCH {7+}\r\nGrüße\r\n')
    expect(text(encodeParts(['A3', 'APPEND', 'INBOX', ['\\Seen'], lit(new Uint8Array([104, 105]))]))).toBe('A3 APPEND INBOX (\\Seen) {2+}\r\nhi\r\n')
  })

  it('splits at synchronizing literals without LITERAL+', () => {
    const segs = encodeParts(['A1', 'LOGIN', astr('ann'), lit('pw')], { literalPlus: false })
    expect(segs.map(String)).toEqual(['A1 LOGIN ann {2}\r\n', 'pw\r\n'])
  })
})
