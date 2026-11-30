import { describe, it, expect } from 'vitest'
import * as s from '#shared/schema.js'
import { rules as rulesSchema } from '#shared/api/filters.js'
import { generate, generateScript, readRules, ruleAtLine, checkRules, quote, HEADER, MAX_SCRIPT } from '../lib/generate.js'
import { syntheticRules } from './sieve-fake.js'

const R = [
  { field: 'tocc', value: 'fsb@fsb.example', folder: 'Lists.FSB' },
  { field: 'subject', value: '[Homebrew_PCBs]', folder: 'Lists.HomebrewPCB' }
]

describe('generate', () => {
  it('writes the plan example', () => {
    const { script, ruleLines } = generate(R)
    const lines = script.split('\r\n')
    expect(lines[0].startsWith(HEADER)).toBe(true)
    expect(script).toContain('require "fileinto";\r\n')
    expect(script).not.toContain(':create')
    expect(script).not.toContain('mailbox')
    expect(script).toContain('# 1  To or Cc contains "fsb@fsb.example"  ->  Lists.FSB\r\n' +
      'if header :contains ["to", "cc"] "fsb@fsb.example" { fileinto "Lists.FSB"; stop; }\r\n')
    expect(script).toContain('if header :contains "subject" "[Homebrew_PCBs]" { fileinto "Lists.HomebrewPCB"; stop; }')
    expect(lines[ruleLines[1] - 1]).toMatch(/^# 2 {2}Subject/)
    expect(lines[ruleLines[1]]).toMatch(/^if header :contains "subject"/)
    expect(script.endsWith('\r\n')).toBe(true)
    expect(script).not.toMatch(/[^\r]\n/)
  })

  it('maps every field', () => {
    const script = generateScript([
      { field: 'from', value: 'a', folder: 'F' },
      { field: 'to', value: 'b', folder: 'F' },
      { field: 'cc', value: 'c', folder: 'F' },
      { field: 'header', header: 'List-Id', value: 'd', folder: 'F' },
      { field: 'body', value: 'e', folder: 'F' }
    ])
    expect(script).toContain('require ["fileinto", "body"];')
    expect(script).toContain('if header :contains "from" "a"')
    expect(script).toContain('if header :contains "to" "b"')
    expect(script).toContain('if header :contains "cc" "c"')
    expect(script).toContain('if header :contains "List-Id" "d"')
    expect(script).toContain('if body :text :contains "e"')
    expect(script).toContain('# 4  List-Id contains "d"  ->  F')
  })

  it('needs no require without rules', () => {
    const script = generateScript([])
    expect(script).not.toContain('require')
    expect(readRules(script)).toEqual([])
  })

  it('escapes quotes and backslashes', () => {
    expect(quote('a"b\\c')).toBe('"a\\"b\\\\c"')
    const script = generateScript([{ field: 'subject', value: 'say "hi" \\o/', folder: 'A "b"' }])
    expect(script).toContain('if header :contains "subject" "say \\"hi\\" \\\\o/" { fileinto "A \\"b\\""; stop; }')
  })

  it('cannot be broken out of with a crafted value', () => {
    const value = '" { discard; } if true { redirect "x@evil.example'
    const script = generateScript([{ field: 'subject', value, folder: 'F' }])
    expect(script).not.toContain('{ discard; }"')
    expect(script).toContain('\\" { discard; } if true { redirect \\"x@evil.example"')
  })

  it('reads the rules back, also with Unicode', () => {
    const rules = [...R, { field: 'header', header: 'X-Liste', value: 'Grüße ✓', folder: 'Ordner.Öl' }]
    expect(readRules(generateScript(rules))).toEqual(rules)
    expect(readRules(generateScript(rules).replace(/\r\n/g, '\n'))).toEqual(rules)
  })

  it('keeps only rule fields, in a fixed order', () => {
    const a = generateScript([{ folder: 'F', value: 'v', field: 'from', header: 'X-Ignored' }])
    const b = generateScript([{ field: 'from', value: 'v', folder: 'F' }])
    expect(a).toBe(b)
  })

  it('opens a script edited elsewhere as null', () => {
    expect(readRules('require "fileinto";\r\nif true { keep; }\r\n')).toBe(null)
    expect(readRules(`${HEADER}not-base64!!\r\n`)).toBe(null)
    expect(readRules(`${HEADER}${btoa('{"v":99,"rules":[]}')}\r\n`)).toBe(null)
    expect(readRules(null)).toBe(null)
  })

  it('finds the rule at a line', () => {
    const { ruleLines } = generate(R)
    expect(ruleAtLine(ruleLines, 1)).toBe(-1)
    expect(ruleAtLine(ruleLines, ruleLines[0])).toBe(0)
    expect(ruleAtLine(ruleLines, ruleLines[0] + 1)).toBe(0)
    expect(ruleAtLine(ruleLines, ruleLines[1] + 1)).toBe(1)
    expect(ruleAtLine(ruleLines, ruleLines[1] + 2)).toBe(-1)
    expect(ruleAtLine(ruleLines, null)).toBe(-1)
    expect(ruleAtLine([], 5)).toBe(-1)
  })

  it('refuses what Sieve cannot hold', () => {
    expect(checkRules(R)).toEqual([])
    expect(checkRules([{ field: 'header', value: 'x', folder: 'F' }])).toEqual([
      { index: 0, field: 'rules[0].header', message: expect.any(String) }
    ])
    expect(checkRules([R[0], { field: 'from', value: 'a\r\nb', folder: 'F' }])[0].field).toBe('rules[1].value')
    expect(checkRules([{ field: 'from', value: 'a', folder: 'F\n' }])[0].field).toBe('rules[0].folder')
  })
})

describe('1,700 synthetic rules', () => {
  const rules = syntheticRules(1700)

  it('match the API schema', () => {
    expect(s.check(rulesSchema, rules).ok).toBe(true)
  })

  it('make a script under the 1 MB limit, fast', () => {
    const t0 = performance.now()
    const { script, ruleLines } = generate(rules)
    const ms = performance.now() - t0
    const bytes = new TextEncoder().encode(script).length
    expect(bytes).toBeLessThan(MAX_SCRIPT / 2)
    expect(ruleLines).toHaveLength(1700)
    expect(ms).toBeLessThan(500)
  })

  it('read back fast and the same', () => {
    const script = generateScript(rules)
    const t0 = performance.now()
    const back = readRules(script)
    expect(performance.now() - t0).toBeLessThan(500)
    expect(back).toEqual(rules)
  })

  it('map every line to its rule fast', () => {
    const { script, ruleLines } = generate(rules)
    const lines = script.split('\r\n')
    const t0 = performance.now()
    for (let i = 0; i < rules.length; i++) {
      expect(ruleAtLine(ruleLines, ruleLines[i] + 1)).toBe(i)
      expect(lines[ruleLines[i]]).toMatch(/^if /)
    }
    expect(performance.now() - t0).toBeLessThan(1000)
  })
})
