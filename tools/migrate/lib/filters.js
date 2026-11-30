// SquirrelMail filters plugin rules (filterN=field,value,folder) to the
// boomail rules JSON in shared/api/filters.js. Order is kept. Track L turns
// the rules into Sieve.

import * as s from '../../../shared/schema.js'
import { rule as ruleSchema, rules as rulesSchema } from '../../../shared/api/filters.js'

// SquirrelMail "where" values.
export const FIELD_MAP = Object.freeze({
  'From': 'from',
  'To': 'to',
  'Cc': 'cc',
  'To or Cc': 'tocc',
  'Subject': 'subject',
  'Header': 'header',
  'Message Body': 'body',
  'Body': 'body'
})

// Rule keys in numeric order. SquirrelMail stops at the first gap; boomail
// keeps every rule and warns about the gap.
export function filterKeys(prefs) {
  return [...prefs.keys()]
    .map(k => /^filter(\d+)$/.exec(k))
    .filter(Boolean)
    .map(m => ({ key: m[0], n: Number(m[1]) }))
    .sort((a, b) => a.n - b.n)
}

// Returns { rules, warnings, skipped }. folders: optional Set of the user's
// IMAP folders; rules that point to a folder not in it get a warning.
export function convertFilters(prefs, { folders } = {}) {
  const rules = [], warnings = [], skipped = []
  const keys = filterKeys(prefs)
  keys.forEach(({ key, n }, i) => {
    if (n !== (i ? keys[i - 1].n : -1) + 1) {
      warnings.push(`${key}: numbering gap before it. SquirrelMail ignored rules from here on; boomail keeps them.`)
    }
    const parts = prefs.get(key).split(',')
    if (parts.length < 3) {
      skipped.push(`${key}: not "field,value,folder".`)
      return
    }
    if (parts.length > 3) warnings.push(`${key}: extra commas; used the first three parts like SquirrelMail.`)
    const [where, rawValue, folder] = parts
    const field = FIELD_MAP[where]
    if (!field) {
      skipped.push(`${key}: unknown field "${where}".`)
      return
    }
    let value = rawValue.replace(/###COMMA###/g, ',')
    const r = { field, value, folder }
    if (field === 'header') {
      const at = value.indexOf(':')
      if (at <= 0) {
        skipped.push(`${key}: header rule without "Name: value".`)
        return
      }
      r.header = value.slice(0, at).trim()
      r.value = value.slice(at + 1).trim()
    }
    const res = s.check(ruleSchema, r)
    if (!res.ok) {
      skipped.push(`${key}: ${res.errors.map(e => `${e.path} ${e.message}`).join(' ')}`)
      return
    }
    if (folders && !folders.has(folder)) warnings.push(`${key}: folder "${folder}" does not exist.`)
    rules.push(res.value)
  })
  const all = s.check(rulesSchema, rules)
  if (!all.ok) throw new Error(`Rules do not match shared/api/filters.js: ${all.errors[0].path} ${all.errors[0].message}`)
  return { rules: all.value, warnings, skipped }
}
