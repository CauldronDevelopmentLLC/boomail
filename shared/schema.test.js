import { describe, it, expect } from 'vitest'
import * as s from './schema.js'

const ok = (schema, v) => s.check(schema, v)
const errs = (schema, v) => s.check(schema, v).errors

describe('string', () => {
  it('accepts text within bounds', () => {
    expect(ok(s.string(), '')).toEqual({ ok: true, value: '', errors: [] })
    expect(ok(s.string({ min: 2, max: 3 }), 'abc').value).toBe('abc')
  })
  it('rejects other types and bad lengths', () => {
    expect(errs(s.string(), 5)).toEqual([{ path: '', message: 'Must be text.' }])
    expect(errs(s.string({ min: 1 }), '')[0].message).toBe('Required.')
    expect(errs(s.string({ min: 2 }), 'a')[0].message).toMatch(/at least 2/)
    expect(errs(s.string({ max: 2 }), 'abc')[0].message).toMatch(/at most 2/)
  })
  it('checks a pattern', () => {
    expect(ok(s.string({ pattern: /^a+$/ }), 'aaa').ok).toBe(true)
    expect(errs(s.string({ pattern: /^a+$/ }), 'ab')[0].message).toMatch(/format/)
  })
  it('trims when asked', () => {
    expect(ok(s.string({ trim: true, min: 1 }), '  x ').value).toBe('x')
    expect(ok(s.string({ trim: true, min: 1 }), '   ').ok).toBe(false)
  })
  it('rejects null and undefined', () => {
    expect(ok(s.string(), null).ok).toBe(false)
    expect(ok(s.string(), undefined).ok).toBe(false)
  })
})

describe('number', () => {
  it('accepts numbers within bounds', () => {
    expect(ok(s.number({ min: 0, max: 10 }), 10).value).toBe(10)
    expect(ok(s.number(), -1.5).value).toBe(-1.5)
  })
  it('rejects NaN, Infinity, strings and out of range', () => {
    expect(ok(s.number(), NaN).ok).toBe(false)
    expect(ok(s.number(), Infinity).ok).toBe(false)
    expect(ok(s.number(), '5').ok).toBe(false)
    expect(errs(s.number({ min: 1 }), 0)[0].message).toMatch(/at least 1/)
    expect(errs(s.number({ max: 1 }), 2)[0].message).toMatch(/at most 1/)
  })
  it('checks integers', () => {
    expect(ok(s.number({ int: true }), 3).ok).toBe(true)
    expect(errs(s.number({ int: true }), 3.5)[0].message).toMatch(/whole/)
  })
  it('coerces numeric text when asked', () => {
    expect(ok(s.number({ int: true, coerce: true }), '42').value).toBe(42)
    expect(ok(s.number({ coerce: true }), ' 4.5 ').value).toBe(4.5)
    expect(ok(s.number({ coerce: true }), '4x').ok).toBe(false)
    expect(ok(s.number({ coerce: true }), '').ok).toBe(false)
  })
})

describe('boolean', () => {
  it('accepts booleans only', () => {
    expect(ok(s.boolean(), false).value).toBe(false)
    expect(ok(s.boolean(), 'true').ok).toBe(false)
    expect(ok(s.boolean(), 0).ok).toBe(false)
  })
  it('coerces query text when asked', () => {
    const b = s.boolean({ coerce: true })
    for (const v of ['1', 'true', 'on', 'yes']) expect(ok(b, v).value).toBe(true)
    for (const v of ['0', 'false', 'off', 'no', '']) expect(ok(b, v).value).toBe(false)
    expect(ok(b, 'maybe').ok).toBe(false)
  })
})

describe('enum', () => {
  it('accepts listed values only', () => {
    const e = s.enum(['a', 'b'])
    expect(ok(e, 'a').value).toBe('a')
    expect(errs(e, 'c')[0].message).toBe('Must be one of: a, b.')
    expect(s.oneOf).toBe(s.enum)
  })
  it('keeps the values', () => {
    expect(s.enum(['x', 1]).values).toEqual(['x', 1])
  })
})

describe('array', () => {
  it('checks every item and names the index', () => {
    const a = s.array(s.number())
    expect(ok(a, [1, 2]).value).toEqual([1, 2])
    expect(errs(a, [1, 'x', 3, 'y'])).toEqual([
      { path: '[1]', message: 'Must be a number.' },
      { path: '[3]', message: 'Must be a number.' }
    ])
  })
  it('checks length', () => {
    expect(errs(s.array(s.number(), { max: 1 }), [1, 2])[0].message).toMatch(/at most 1/)
    expect(errs(s.array(s.number(), { min: 1 }), [])[0].message).toMatch(/at least 1/)
    expect(errs(s.array(s.number()), 'x')[0].message).toBe('Must be a list.')
  })
  it('returns a new array with cleaned items', () => {
    const input = [{ a: 1 }]
    const out = ok(s.array(s.object({ a: s.number(), b: s.optional(s.number(), 2) })), input).value
    expect(out).toEqual([{ a: 1, b: 2 }])
    expect(input).toEqual([{ a: 1 }])
  })
})

describe('object', () => {
  const o = s.object({ a: s.string(), b: s.optional(s.number()) })
  it('accepts the shape', () => {
    expect(ok(o, { a: 'x' }).value).toEqual({ a: 'x' })
    expect(ok(o, { a: 'x', b: 1 }).value).toEqual({ a: 'x', b: 1 })
  })
  it('rejects unknown keys', () => {
    expect(errs(o, { a: 'x', c: 1 })).toEqual([{ path: 'c', message: 'Unknown field.' }])
  })
  it('reports missing required keys', () => {
    expect(errs(o, {})).toEqual([{ path: 'a', message: 'Must be text.' }])
  })
  it('rejects non-objects', () => {
    for (const v of [null, [], 'x', 1]) expect(errs(o, v)[0].message).toBe('Must be an object.')
  })
  it('names nested paths', () => {
    const n = s.object({ ids: s.array(s.object({ email: s.email() })) })
    expect(errs(n, { ids: [{ email: 'a@b.co' }, { email: 'bad' }] })).toEqual([
      { path: 'ids[1].email', message: 'Must be an email address.' }
    ])
  })
  it('does not trust inherited keys', () => {
    const v = Object.create({ a: 'inherited' })
    expect(ok(o, v).ok).toBe(false)
  })
  it('ignores a __proto__ key safely', () => {
    const r = ok(o, JSON.parse('{"a":"x","__proto__":{"p":1}}'))
    expect(r.ok).toBe(false)
    expect(r.errors[0].path).toBe('__proto__')
    expect({}.p).toBeUndefined()
  })
  it('collects every error', () => {
    expect(errs(s.object({ a: s.number(), b: s.number() }), { a: 'x', b: 'y', c: 1 })).toHaveLength(3)
  })
})

describe('optional', () => {
  it('passes undefined and fills defaults', () => {
    expect(ok(s.optional(s.number()), undefined)).toEqual({ ok: true, value: undefined, errors: [] })
    expect(ok(s.optional(s.number(), 5), undefined).value).toBe(5)
    expect(ok(s.optional(s.number(), 5), 6).value).toBe(6)
  })
  it('still checks a given value', () => {
    expect(ok(s.optional(s.number()), 'x').ok).toBe(false)
    expect(ok(s.optional(s.number()), null).ok).toBe(false)
  })
  it('copies object defaults', () => {
    const sc = s.object({ list: s.optional(s.array(s.number()), [1]) })
    const a = ok(sc, {}).value
    a.list.push(2)
    expect(ok(sc, {}).value.list).toEqual([1])
  })
  it('calls function defaults', () => {
    expect(ok(s.optional(s.array(s.number()), () => [3]), undefined).value).toEqual([3])
  })
  it('drops absent optional keys from objects', () => {
    expect(Object.keys(ok(s.object({ a: s.optional(s.number()) }), {}).value)).toEqual([])
  })
})

describe('nullable and union', () => {
  it('nullable accepts null', () => {
    expect(ok(s.nullable(s.number()), null).value).toBe(null)
    expect(ok(s.nullable(s.number()), 1).value).toBe(1)
    expect(ok(s.nullable(s.number()), undefined).ok).toBe(false)
  })
  it('union takes the first match', () => {
    const u = s.union(s.number(), s.string())
    expect(ok(u, 1).value).toBe(1)
    expect(ok(u, 'a').value).toBe('a')
    expect(errs(u, true)).toEqual([{ path: '', message: 'Must be text.' }])
  })
})

describe('custom and func', () => {
  it('uses the predicate', () => {
    expect(ok(s.func(), () => 1).ok).toBe(true)
    expect(errs(s.func(), 1)[0].message).toBe('Must be a function.')
    expect(errs(s.custom(v => v === 1, 'Must be one.'), 2)[0].message).toBe('Must be one.')
  })
})

describe('email', () => {
  const good = ['a@b.co', 'jo@labs.example', 'first.last+tag@sub.example.org', 'Jo@example.com', "o'brien@x.ie"]
  const bad = ['', 'a', '@b.co', 'a@', 'a@b', 'a b@c.co', 'a@b..co', 'a@-b.co', '.a@b.co', 'a.@b.co', 'a..b@c.co',
    'a@b.c', '<a@b.co>', 'a@b.co\nBcc: x@y.co', 'a,b@c.co', '*@jo.example.com', `${'x'.repeat(65)}@b.co`]
  it('accepts plain addresses', () => {
    for (const v of good) expect(ok(s.email(), v).ok, v).toBe(true)
  })
  it('rejects malformed addresses', () => {
    for (const v of bad) expect(ok(s.email(), v).ok, JSON.stringify(v)).toBe(false)
  })
  it('accepts *@domain only with wildcard', () => {
    const w = s.email({ wildcard: true })
    expect(ok(w, '*@jo.example.com').ok).toBe(true)
    expect(ok(w, 'a@jo.example.com').ok).toBe(true)
    expect(ok(w, '*@joe').ok).toBe(false)
    expect(ok(w, 'a*@jo.example.com').ok).toBe(true) // a literal * is legal in a local part
    expect(errs(w, 'x')[0].message).toMatch(/\*@domain/)
  })
  it('trims and allows empty when asked', () => {
    expect(ok(s.email(), ' a@b.co ').value).toBe('a@b.co')
    expect(ok(s.email({ empty: true }), '').value).toBe('')
    expect(ok(s.email(), '').ok).toBe(false)
  })
  it('isEmail matches the builder', () => {
    expect(s.isEmail('a@b.co')).toBe(true)
    expect(s.isEmail('*@b.co')).toBe(false)
    expect(s.isEmail('*@b.co', { wildcard: true })).toBe(true)
    expect(s.isEmail(5)).toBe(false)
  })
})

describe('check and parse', () => {
  it('check never throws on bad input', () => {
    expect(s.check(s.object({ a: s.number() }), undefined).ok).toBe(false)
  })
  it('parse returns the value or throws with errors', () => {
    expect(s.parse(s.number(), 1)).toBe(1)
    try {
      s.parse(s.object({ a: s.number() }), { a: 'x' })
      throw new Error('no throw')
    } catch (e) {
      expect(e.message).toBe('a: Must be a number.')
      expect(e.errors).toEqual([{ path: 'a', message: 'Must be a number.' }])
    }
  })
  it('schemas are frozen and describe themselves', () => {
    const o = s.object({ a: s.string({ max: 3 }) })
    expect(Object.isFrozen(o)).toBe(true)
    expect(o.kind).toBe('object')
    expect(o.shape.a.max).toBe(3)
  })
})

describe('describe', () => {
  it('returns a frozen copy with a description, for every kind', () => {
    const all = [s.string(), s.number(), s.boolean(), s.oneOf(['a']), s.array(s.string()), s.object({}),
      s.optional(s.string(), 'x'), s.nullable(s.number()), s.union(s.string(), s.number()), s.email(), s.custom(() => true)]
    for (const sc of all) {
      const d = sc.describe('Some text.')
      expect(d.description, sc.kind).toBe('Some text.')
      expect(d.kind).toBe(sc.kind)
      expect(Object.isFrozen(d)).toBe(true)
      expect(sc.description).toBeUndefined()
      expect(d.describe('Other.').description).toBe('Other.')
    }
  })
  it('keeps the checks', () => {
    const d = s.optional(s.number({ min: 1 }), 5).describe('n')
    expect(s.check(d, undefined).value).toBe(5)
    expect(s.check(d, 0).ok).toBe(false)
    expect(s.check(s.object({ a: s.string().describe('a') }), { a: 'x' }).value).toEqual({ a: 'x' })
  })
})

describe('toJSONSchema', () => {
  const j = s.toJSONSchema
  it('maps scalars with their bounds', () => {
    expect(j(s.string({ min: 1, max: 5, pattern: /^a+$/ }))).toEqual({ type: 'string', minLength: 1, maxLength: 5, pattern: '^a+$' })
    expect(j(s.string())).toEqual({ type: 'string' })
    expect(j(s.number({ int: true, min: 1, max: 100 }))).toEqual({ type: 'integer', minimum: 1, maximum: 100 })
    expect(j(s.number())).toEqual({ type: 'number' })
    expect(j(s.boolean())).toEqual({ type: 'boolean' })
    expect(j(s.oneOf(['a', 'b']))).toEqual({ type: 'string', enum: ['a', 'b'] })
    expect(j(s.oneOf([true]))).toEqual({ type: 'boolean', enum: [true] })
    expect(j(s.email())).toEqual({ type: 'string', maxLength: 254, format: 'email' })
    expect(j(s.email({ wildcard: true }))).toEqual({ type: 'string', maxLength: 254 })
  })
  it('maps objects: required, optional with defaults, no extra keys', () => {
    const sc = s.object({
      ref: s.string({ min: 1 }).describe('The ref.'),
      all: s.optional(s.boolean(), false).describe('Every header.'),
      tags: s.optional(s.array(s.string(), { min: 1, max: 3 })),
      list: s.optional(s.array(s.string()), () => [])
    })
    expect(j(sc)).toEqual({
      type: 'object',
      properties: {
        ref: { type: 'string', minLength: 1, description: 'The ref.' },
        all: { type: 'boolean', default: false, description: 'Every header.' },
        tags: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 },
        list: { type: 'array', items: { type: 'string' } }
      },
      required: ['ref'],
      additionalProperties: false
    })
    expect(j(s.object({}))).toEqual({ type: 'object', properties: {}, required: [], additionalProperties: false })
  })
  it('maps nullable and union', () => {
    expect(j(s.nullable(s.string({ max: 2 })))).toEqual({ type: ['string', 'null'], maxLength: 2 })
    expect(j(s.nullable(s.oneOf(['a'])))).toEqual({ type: ['string', 'null'], enum: ['a', null] })
    expect(j(s.nullable(s.union(s.string(), s.number())))).toEqual({ anyOf: [{ anyOf: [{ type: 'string' }, { type: 'number' }] }, { type: 'null' }] })
    expect(j(s.union(s.string(), s.number()).describe('Either.'))).toEqual({ anyOf: [{ type: 'string' }, { type: 'number' }], description: 'Either.' })
  })
  it('takes the outer description over the inner one', () => {
    expect(j(s.optional(s.string().describe('inner')).describe('outer')).description).toBe('outer')
    expect(j(s.optional(s.string().describe('inner'))).description).toBe('inner')
  })
  it('refuses custom schemas', () => {
    expect(() => j(s.func())).toThrow(/no JSON Schema/)
    expect(() => j(s.object({ f: s.func() }))).toThrow(/custom/)
  })
})
