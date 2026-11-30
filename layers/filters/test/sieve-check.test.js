// The generated scripts pass the Sieve checker in core's fake SieveStore.
import { describe, it, expect } from 'vitest'
import { checkSieve } from '#layers/core/server/adapters/fake/sieve-check.js'
import { generateScript } from '../lib/generate.js'
import { syntheticRules } from './sieve-fake.js'

describe('generated Sieve', () => {
  it('is valid for every field', () => {
    expect(checkSieve(generateScript(syntheticRules(14)))).toEqual({ ok: true, errors: [] })
  })

  it('is valid with quotes, backslashes and Unicode', () => {
    const script = generateScript([
      { field: 'subject', value: 'say "hi" \\o/ { stop; } #', folder: 'A "b" \\ c' },
      { field: 'header', header: 'X-Liste', value: 'Grüße ✓', folder: 'Ordner.Öl' }
    ])
    expect(checkSieve(script)).toEqual({ ok: true, errors: [] })
  })

  it('is valid with no rules', () => {
    expect(checkSieve(generateScript([])).ok).toBe(true)
  })

  it('is valid for 1,700 rules', () => {
    expect(checkSieve(generateScript(syntheticRules(1700))).ok).toBe(true)
  })
})
