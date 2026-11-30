// PHP serialize() reader. No eval. SquirrelMail stores some prefs (hililist,
// security_tokens) this way. String lengths in PHP count bytes, so the
// parser works on a Buffer and decodes strings as UTF-8 (latin1 if invalid).
//
//   unserialize('a:1:{i:0;s:3:"abc";}') -> { 0: 'abc' }
//
// Arrays come back as plain objects (PHP arrays are ordered maps). Use
// toList() for a list. Objects (O:) come back as { __class, ...props }.

const utf8 = new TextDecoder('utf-8', { fatal: true })
const latin1 = new TextDecoder('latin1')

export function decodeText(bytes) {
  try { return utf8.decode(bytes) } catch { return latin1.decode(bytes) }
}

export function unserialize(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8')
  let pos = 0

  const fail = msg => { throw new Error(`PHP unserialize: ${msg} at byte ${pos}.`) }
  const expect = ch => {
    if (buf[pos] !== ch.charCodeAt(0)) fail(`expected "${ch}"`)
    pos++
  }
  const readUntil = ch => {
    const end = buf.indexOf(ch, pos)
    if (end < 0) fail(`missing "${ch}"`)
    const s = buf.toString('latin1', pos, end)
    pos = end + 1
    return s
  }
  const readInt = ch => {
    const s = readUntil(ch)
    if (!/^[+-]?\d+$/.test(s)) fail('bad integer')
    return Number(s)
  }
  const readString = () => {
    const len = readInt(':')
    expect('"')
    if (len < 0 || pos + len > buf.length) fail('string too long')
    const s = decodeText(buf.subarray(pos, pos + len))
    pos += len
    expect('"')
    return s
  }
  const readEntries = () => {
    const n = readInt(':')
    expect('{')
    const out = {}
    for (let i = 0; i < n; i++) {
      const k = value()
      if (typeof k !== 'string' && typeof k !== 'number') fail('bad key')
      out[k] = value()
    }
    expect('}')
    return out
  }

  function value() {
    const t = String.fromCharCode(buf[pos++])
    if (t === 'N') { expect(';'); return null }
    expect(':')
    switch (t) {
      case 'b': {
        const v = readInt(';')
        if (v !== 0 && v !== 1) fail('bad boolean')
        return v === 1
      }
      case 'i': return readInt(';')
      case 'd': {
        const s = readUntil(';')
        if (s === 'INF') return Infinity
        if (s === '-INF') return -Infinity
        if (s === 'NAN') return NaN
        const v = Number(s)
        if (s === '' || Number.isNaN(v)) fail('bad float')
        return v
      }
      case 's': { const s = readString(); expect(';'); return s }
      case 'a': return readEntries()
      case 'O': {
        const name = readString()
        expect(':')
        return { __class: name, ...readEntries() }
      }
      default: return fail(`unknown type "${t}"`)
    }
  }

  const v = value()
  if (pos !== buf.length) fail('trailing data')
  return v
}

// A value that looks like PHP serialize() output.
export function looksSerialized(s) {
  return typeof s === 'string' && /^(N;|[bid]:[^;]*;|s:\d+:"|a:\d+:\{|O:\d+:")/.test(s)
}

// PHP array (object with keys 0..n-1) to a JS list, in key order.
export function toList(v) {
  if (Array.isArray(v)) return v
  if (v && typeof v === 'object') return Object.keys(v).filter(k => k !== '__class').map(k => v[k])
  return []
}
