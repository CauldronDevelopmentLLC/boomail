import { describe, it, expect } from 'vitest'
import { decodeCp1252, wrapTextDecoder, installCp1252, isCp1252Label, CP1252_LABELS } from '../server/lib/cp1252.js'

const bytes = (...b) => new Uint8Array(b)

describe('windows-1252 decoding', () => {
  it('maps 0x80-0x9f with the windows-1252 table', () => {
    expect(decodeCp1252(bytes(0x80, 0x93, 0x48, 0x69, 0x94, 0x96, 0x97, 0x85, 0x99))).toBe('€“Hi”–—…™')
    expect(decodeCp1252(bytes(0x81, 0x8d, 0x8f, 0x90, 0x9d))).toBe('\u0081\u008d\u008f\u0090\u009d')
    expect(decodeCp1252(bytes(0xe9, 0xfc, 0xa0))).toBe('éü ')
  })

  it('reads every kind of buffer', () => {
    const b = bytes(0x41, 0x80, 0x42)
    expect(decodeCp1252(b.buffer)).toBe('A€B')
    expect(decodeCp1252(new DataView(b.buffer, 1, 1))).toBe('€')
    expect(decodeCp1252(undefined)).toBe('')
    expect(() => decodeCp1252('x')).toThrow(TypeError)
  })

  it('handles long input', () => {
    const big = new Uint8Array(100000).fill(0x80)
    expect(decodeCp1252(big)).toBe('€'.repeat(100000))
  })

  it('wraps TextDecoder for the WHATWG labels only', () => {
    const TD = wrapTextDecoder(TextDecoder)
    for (const label of ['windows-1252', 'CP1252', ' latin1 ', 'iso-8859-1', 'us-ascii']) {
      const d = new TD(label)
      expect(d.encoding).toBe('windows-1252')
      expect(d.decode(bytes(0x80, 0x9c))).toBe('€œ')
    }
    const u = new TD('utf-8')
    expect(u.encoding).toBe('utf-8')
    expect(u.decode(bytes(0xe2, 0x82, 0xac))).toBe('€')
    expect(new TD().decode(bytes(0xc3, 0xa9))).toBe('é')
    expect(new TD('iso-8859-2').decode(bytes(0xb1))).toBe('ą')
    expect(() => new TD('no-such-charset')).toThrow(RangeError)
    expect(new TD('windows-1252')).toBeInstanceOf(TextDecoder)
    expect(wrapTextDecoder(TD)).toBe(TD)
  })

  it('installs once', () => {
    // test/setup.js may already have installed the fix on globalThis, so the
    // first call here can return false. Installing is idempotent either way.
    const target = { TextDecoder }
    expect(typeof installCp1252(target)).toBe('boolean')
    const W = target.TextDecoder
    expect(installCp1252(target)).toBe(false)
    expect(target.TextDecoder).toBe(W)
    expect(new W('windows-1252').decode(bytes(0x80))).toBe('€')
  })

  it('knows the labels', () => {
    expect(CP1252_LABELS.size).toBe(17)
    expect(isCp1252Label('X-CP1252')).toBe(true)
    expect(isCp1252Label('iso-8859-15')).toBe(false)
  })
})
