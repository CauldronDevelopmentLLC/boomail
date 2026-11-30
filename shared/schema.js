// boomail's schema checker. No packages. Used by the server (requests and
// prefs files), the API client (responses), the fakes and the contract tests.
//
//   import * as s from '#shared/schema.js'
//   const login = s.object({ email: s.email(), password: s.string({ min: 1 }) })
//   const { ok, value, errors } = s.check(login, body)
//
// errors is a list of { path, message }. path names the field, for example
// "identities[1].email". The root path is "".
// object() rejects unknown keys. optional(schema, default) fills a default
// when the key is missing or undefined.
//
// Every schema has describe(text): a frozen copy with description set. The
// description shows in toJSONSchema(), the JSON Schema the AI model sees:
//   s.optional(s.boolean(), false).describe('Return every raw header.')

const fail = (errors, path, message) => { errors.push({ path, message }); return undefined }
const join = (path, key) => typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

function make(kind, opts, run) {
  return Object.freeze({ kind, ...opts, run, describe })
}

// A copy of the schema with a description. Works on every kind.
function describe(text) {
  return Object.freeze({ ...this, description: String(text) })
}

export function string({ min = 0, max = Infinity, pattern, trim = false } = {}) {
  return make('string', { min, max, pattern }, (v, path, errors) => {
    if (typeof v !== 'string') return fail(errors, path, 'Must be text.')
    if (trim) v = v.trim()
    if (v.length < min) return fail(errors, path, min === 1 ? 'Required.' : `Must be at least ${min} characters.`)
    if (v.length > max) return fail(errors, path, `Must be at most ${max} characters.`)
    if (pattern && !pattern.test(v)) return fail(errors, path, 'Has the wrong format.')
    return v
  })
}

export function number({ int = false, min = -Infinity, max = Infinity, coerce = false } = {}) {
  return make('number', { int, min, max }, (v, path, errors) => {
    if (coerce && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) v = Number(v)
    if (typeof v !== 'number' || !Number.isFinite(v)) return fail(errors, path, 'Must be a number.')
    if (int && !Number.isInteger(v)) return fail(errors, path, 'Must be a whole number.')
    if (v < min) return fail(errors, path, `Must be at least ${min}.`)
    if (v > max) return fail(errors, path, `Must be at most ${max}.`)
    return v
  })
}

const TRUE = ['1', 'true', 'on', 'yes']
const FALSE = ['0', 'false', 'off', 'no', '']

export function boolean({ coerce = false } = {}) {
  return make('boolean', {}, (v, path, errors) => {
    if (coerce && typeof v === 'string') {
      if (TRUE.includes(v)) return true
      if (FALSE.includes(v)) return false
    }
    if (typeof v !== 'boolean') return fail(errors, path, 'Must be true or false.')
    return v
  })
}

export function oneOf(values) {
  const list = Object.freeze([...values])
  return make('enum', { values: list }, (v, path, errors) =>
    list.includes(v) ? v : fail(errors, path, `Must be one of: ${list.join(', ')}.`))
}
export { oneOf as enum }

export function array(item, { min = 0, max = Infinity } = {}) {
  return make('array', { item, min, max }, (v, path, errors) => {
    if (!Array.isArray(v)) return fail(errors, path, 'Must be a list.')
    if (v.length < min) return fail(errors, path, `Must have at least ${min} items.`)
    if (v.length > max) return fail(errors, path, `Must have at most ${max} items.`)
    const before = errors.length
    const out = v.map((x, i) => item.run(x, join(path, i), errors))
    return errors.length === before ? out : undefined
  })
}

export function object(shape) {
  const keys = Object.keys(shape)
  return make('object', { shape: Object.freeze({ ...shape }) }, (v, path, errors) => {
    if (!isObject(v)) return fail(errors, path, 'Must be an object.')
    const before = errors.length
    for (const k of Object.keys(v)) {
      if (!Object.hasOwn(shape, k)) fail(errors, join(path, k), 'Unknown field.')
    }
    const out = {}
    for (const k of keys) {
      const r = shape[k].run(Object.hasOwn(v, k) ? v[k] : undefined, join(path, k), errors)
      if (r !== undefined) out[k] = r
    }
    return errors.length === before ? out : undefined
  })
}

// A missing (undefined) value passes. With a default, the default is used.
export function optional(schema, fallback) {
  return make('optional', { inner: schema, fallback }, (v, path, errors) => {
    if (v === undefined) return typeof fallback === 'function' ? fallback() : clone(fallback)
    return schema.run(v, path, errors)
  })
}

export function nullable(schema) {
  return make('nullable', { inner: schema }, (v, path, errors) =>
    v === null ? null : schema.run(v, path, errors))
}

// The first schema that passes wins. Errors come from the last one tried.
export function union(...schemas) {
  return make('union', { options: schemas }, (v, path, errors) => {
    let last = []
    for (const sc of schemas) {
      const errs = []
      const r = sc.run(v, path, errs)
      if (!errs.length) return r
      last = errs
    }
    errors.push(...last)
    return undefined
  })
}

// A value the predicate accepts, for example a function or a component.
export function custom(predicate, message = 'Has the wrong type.') {
  return make('custom', {}, (v, path, errors) => predicate(v) ? v : fail(errors, path, message))
}

export const func = () => custom(v => typeof v === 'function', 'Must be a function.')

// Plain address: local@domain. With wildcard: also *@domain.
// With empty: the empty string also passes (an unset Reply-To).
const LOCAL = /^[^\s@"(),:;<>[\]\\]+$/
const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i

export function isEmail(v, { wildcard = false } = {}) {
  if (typeof v !== 'string' || v.length > 254) return false
  const at = v.lastIndexOf('@')
  if (at < 1) return false
  const local = v.slice(0, at), domain = v.slice(at + 1)
  if (!DOMAIN.test(domain)) return false
  if (local === '*') return wildcard
  return LOCAL.test(local) && local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..')
}

export function email({ wildcard = false, empty = false } = {}) {
  return make('email', { wildcard, empty }, (v, path, errors) => {
    if (typeof v !== 'string') return fail(errors, path, 'Must be an email address.')
    v = v.trim()
    if (empty && v === '') return v
    if (!isEmail(v, { wildcard })) {
      return fail(errors, path, wildcard ? 'Must be an email address or *@domain.' : 'Must be an email address.')
    }
    return v
  })
}

function clone(v) {
  return v !== null && typeof v === 'object' ? structuredClone(v) : v
}

export function check(schema, value) {
  const errors = []
  const out = schema.run(value, '', errors)
  return errors.length ? { ok: false, value: undefined, errors } : { ok: true, value: out, errors }
}

// JSON Schema (draft 2020-12 subset) for a schema, as OpenAI-style function
// parameters take it. object: properties, required (keys that are not
// optional) and additionalProperties: false. optional: not required, with
// default when the default is a plain value. nullable: type [t, "null"], or
// anyOf with {type: "null"}. union: anyOf. A pattern keeps its source only
// (no flags). custom() has no JSON Schema and throws.
export function toJSONSchema(schema) {
  let out
  switch (schema.kind) {
    case 'string':
      out = { type: 'string' }
      if (schema.min > 0) out.minLength = schema.min
      if (Number.isFinite(schema.max)) out.maxLength = schema.max
      if (schema.pattern) out.pattern = schema.pattern.source
      break
    case 'number':
      out = { type: schema.int ? 'integer' : 'number' }
      if (Number.isFinite(schema.min)) out.minimum = schema.min
      if (Number.isFinite(schema.max)) out.maximum = schema.max
      break
    case 'boolean':
      out = { type: 'boolean' }
      break
    case 'enum': {
      const types = [...new Set(schema.values.map(v => v === null ? 'null' : typeof v))]
      out = types.length === 1 && ['string', 'number', 'boolean'].includes(types[0]) ? { type: types[0] } : {}
      out.enum = [...schema.values]
      break
    }
    case 'array':
      out = { type: 'array', items: toJSONSchema(schema.item) }
      if (schema.min > 0) out.minItems = schema.min
      if (Number.isFinite(schema.max)) out.maxItems = schema.max
      break
    case 'object': {
      const keys = Object.keys(schema.shape)
      out = {
        type: 'object',
        properties: Object.fromEntries(keys.map(k => [k, toJSONSchema(schema.shape[k])])),
        required: keys.filter(k => schema.shape[k].kind !== 'optional'),
        additionalProperties: false
      }
      break
    }
    case 'optional':
      out = toJSONSchema(schema.inner)
      if (schema.fallback !== undefined && typeof schema.fallback !== 'function') out.default = clone(schema.fallback)
      break
    case 'nullable': {
      const inner = toJSONSchema(schema.inner)
      if (typeof inner.type === 'string') {
        out = { ...inner, type: [inner.type, 'null'] }
        if (inner.enum) out.enum = [...inner.enum, null]
      } else {
        out = { anyOf: [inner, { type: 'null' }] }
      }
      break
    }
    case 'union':
      out = { anyOf: schema.options.map(toJSONSchema) }
      break
    case 'email':
      out = { type: 'string', maxLength: 254 }
      if (!schema.wildcard && !schema.empty) out.format = 'email'
      break
    default:
      throw new Error(`toJSONSchema: a ${schema.kind} schema has no JSON Schema.`)
  }
  if (schema.description) out.description = schema.description
  return out
}

// check() that throws. err.errors holds the list.
export function parse(schema, value) {
  const r = check(schema, value)
  if (!r.ok) {
    const err = new Error(r.errors.map(e => `${e.path || '(root)'}: ${e.message}`).join(' '))
    err.errors = r.errors
    throw err
  }
  return r.value
}
