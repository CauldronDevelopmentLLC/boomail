// safeRules: the Sieve tests the user's "boomail-safe" script and the
// site-wide list (deploy/safe-senders-site.js) share.
import { describe, it, expect } from 'vitest'
import { safeRules, generateSafe, emptySafe, SAFE_VARIABLE, normalizeEntry, readSafe } from './safe-senders.js'
import { toBase64 } from './sieve.js'

describe('safeRules', () => {
  it('tests whole addresses and domains apart, each once, in order', () => {
    expect(safeRules(['ann@example.com', '@example.org', 'bo@example.net', 'ann@example.com', '@example.org'])).toEqual([
      'require ["variables", "include"];',
      `global "${SAFE_VARIABLE}";`,
      `if address :all :is "from" ["ann@example.com", "bo@example.net"] { set "${SAFE_VARIABLE}" "1"; }`,
      `if address :domain :is "from" ["example.org"] { set "${SAFE_VARIABLE}" "1"; }`
    ])
  })

  it('declares the variable even for an empty list, so an include still compiles', () => {
    expect(safeRules([])).toEqual(['require ["variables", "include"];', `global "${SAFE_VARIABLE}";`])
  })

  it('quotes what Sieve needs quoted', () => {
    expect(safeRules(['a"b\\c@example.com'])[2]).toBe(`if address :all :is "from" ["a\\"b\\\\c@example.com"] { set "${SAFE_VARIABLE}" "1"; }`)
  })

  it('is what the user script ends with', () => {
    const script = generateSafe({ ...emptySafe(), entries: ['@example.org'], contacts: ['bo@example.net'] })
    expect(script.endsWith(safeRules(['@example.org', 'bo@example.net']).join('\r\n') + '\r\n')).toBe(true)
  })

  it('refuses addresses longer than the RFC 5321 limits, also when reading a saved list', () => {
    const long = `${'a'.repeat(65)}@example.com`
    expect(normalizeEntry(long)).toBeNull()
    expect(normalizeEntry(`ann@${'x'.repeat(250)}.com`)).toBeNull()
    expect(normalizeEntry(`${'a'.repeat(64)}@example.com`)).toBe(`${'a'.repeat(64)}@example.com`)
    const doc = { v: 1, entries: [], contacts: ['ann@example.com', long], scanned: {} }
    const script = `# boomail-safe: ${toBase64(JSON.stringify(doc))}\r\n`
    expect(readSafe(script).contacts).toEqual(['ann@example.com'])
  })
})
