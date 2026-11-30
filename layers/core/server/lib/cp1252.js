// Node 20's TextDecoder decodes the WHATWG windows-1252 labels (windows-1252,
// cp1252, iso-8859-1, latin1, us-ascii, ...) as plain latin1, so bytes
// 0x80-0x9f come out as control characters instead of € ‘ ’ “ ” – — and so
// on. installCp1252() wraps globalThis.TextDecoder so those labels use the
// real windows-1252 table. Every other label goes to the original decoder.
// The core server plugin installs it at startup; test/setup.js can too:
//   import { installCp1252 } from '../layers/core/server/lib/cp1252.js'
//   installCp1252()

// WHATWG labels for windows-1252 (https://encoding.spec.whatwg.org/#names-and-labels).
export const CP1252_LABELS = Object.freeze(new Set([
  'ansi_x3.4-1968', 'ascii', 'cp1252', 'cp819', 'csisolatin1', 'ibm819', 'iso-8859-1', 'iso-ir-100',
  'iso8859-1', 'iso88591', 'iso_8859-1', 'iso_8859-1:1987', 'l1', 'latin1', 'us-ascii', 'windows-1252', 'x-cp1252'
]))

// Code points for 0x80-0x9f. Unassigned bytes (0x81, 0x8d, 0x8f, 0x90, 0x9d) map to themselves.
export const HIGH = Object.freeze([
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178
])

const MARK = Symbol.for('boomail.cp1252')

function bytesOf(input) {
  if (input === undefined || input === null) return new Uint8Array(0)
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  if (input instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && input instanceof SharedArrayBuffer)) return new Uint8Array(input)
  throw new TypeError('The "input" argument must be an ArrayBuffer or an ArrayBufferView.')
}

export function decodeCp1252(input) {
  const b = bytesOf(input)
  let out = ''
  const CHUNK = 8192
  for (let i = 0; i < b.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, b.length)
    const codes = new Array(end - i)
    for (let j = i; j < end; j++) {
      const c = b[j]
      codes[j - i] = c >= 0x80 && c <= 0x9f ? HIGH[c - 0x80] : c
    }
    out += String.fromCharCode.apply(null, codes)
  }
  return out
}

export const isCp1252Label = label => CP1252_LABELS.has(String(label ?? '').trim().toLowerCase())

// A TextDecoder class that fixes the windows-1252 labels and defers to Base for the rest.
export function wrapTextDecoder(Base) {
  if (Base[MARK]) return Base
  class TextDecoder extends Base {
    constructor(label = 'utf-8', options = {}) {
      const cp = isCp1252Label(label)
      super(cp ? 'utf-8' : label, options)
      this._cp1252 = cp
    }
    get encoding() { return this._cp1252 ? 'windows-1252' : super.encoding }
    decode(input, options) {
      return this._cp1252 ? decodeCp1252(input) : super.decode(input, options)
    }
  }
  Object.defineProperty(TextDecoder, MARK, { value: Base })
  return TextDecoder
}

// True when this runtime already decodes windows-1252 correctly.
export function nativeCp1252Works(Base = globalThis.TextDecoder) {
  try {
    return new Base('windows-1252').decode(new Uint8Array([0x80])) === '€'
  } catch {
    return false
  }
}

// Installs the wrapper on target (default globalThis). Safe to call twice.
// Returns true when it installed it.
export function installCp1252(target = globalThis) {
  const Base = target.TextDecoder
  if (!Base || Base[MARK]) return false
  target.TextDecoder = wrapTextDecoder(Base)
  return true
}
