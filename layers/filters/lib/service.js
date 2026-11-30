// Load and save filters through a SieveStore (shared/adapters.js).
// Used by the routes in server/api/. Takes the adapter as an argument, so
// it runs in tests without Nitro.

import * as s from '#shared/schema.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { rules as rulesSchema } from '#shared/api/filters.js'
import { SCRIPT_NAME, MAX_SCRIPT, generate, readRules, ruleAtLine, checkRules } from './generate.js'

// How long the routes wait for ManageSieve, in ms. A route always answers
// within this time, so the editor never spins forever. Tests lower them.
export const TIMEOUTS = { load: 15000, save: 60000 }
export const NO_ANSWER = 'The filter service did not answer. Try again in a minute.'

// Runs work() and rejects with MAIL_SERVER when it takes longer than ms.
// A late result or error from work() is dropped.
export function withTimeout(work, ms, message = NO_ANSWER) {
  let timer
  const run = Promise.resolve().then(work)
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new BoomailError('MAIL_SERVER', message, { detail: { timeout: ms } })), ms)
  })
  run.catch(() => {})
  return Promise.race([run, late]).finally(() => clearTimeout(timer))
}

// -> { readOnly, rules, script }
// The active script is the one Dovecot runs. When it is "boomail" or there
// is none, boomail edits "boomail". Any other active script, or a "boomail"
// without the rules comment, opens read-only.
export async function loadFilters(sieve) {
  const scripts = await sieve.listScripts()
  const active = scripts.find(x => x.active)?.name || null
  const name = active || SCRIPT_NAME
  const content = active || scripts.some(x => x.name === SCRIPT_NAME) ? await sieve.getScript(name) : null
  if (content === null || content === undefined) {
    return { readOnly: false, rules: [], script: null }
  }
  const rules = name === SCRIPT_NAME ? readRules(content) : null
  if (rules) {
    const r = s.check(rulesSchema, rules)
    if (r.ok) return { readOnly: false, rules: r.value, script: null }
  }
  return { readOnly: true, rules: [], script: content }
}

// Writes the rules. replace: true overwrites a script edited elsewhere (the
// user confirmed it) and makes "boomail" active. Throws SIEVE_READONLY, BAD_REQUEST, SIEVE_ERROR (field
// "rules[n]" when the error is in one rule), TOO_LARGE or MAIL_SERVER.
export async function saveFilters(sieve, rules, { replace = false } = {}) {
  const bad = checkRules(rules)
  if (bad.length) throw new BoomailError('BAD_REQUEST', bad[0].message, { field: bad[0].field, detail: bad })

  if (!replace && (await loadFilters(sieve)).readOnly) throw new BoomailError('SIEVE_READONLY', 'Your filters were changed in another program. boomail cannot edit them.')

  const { script, ruleLines } = generate(rules)
  if (new TextEncoder().encode(script).length > MAX_SCRIPT) {
    throw new BoomailError('TOO_LARGE', 'Too many filters. The script is over 1 MB.')
  }

  const check = await sieve.checkScript(script)
  if (!check.ok) throw sieveError(check.errors[0] || { line: null, message: 'The mail server refused the filters.' }, ruleLines)

  try {
    await sieve.putScript(SCRIPT_NAME, script)
  } catch (err) {
    if (isBoomailError(err) && err.code === 'SIEVE_ERROR') {
      throw sieveError({ line: err.detail?.line ?? null, message: err.message }, ruleLines)
    }
    throw err
  }
  await sieve.setActive(SCRIPT_NAME)
  return { rules }
}

// A server error at a script line becomes an error at the rule on that line.
export function sieveError({ line, message }, ruleLines) {
  const i = ruleAtLine(ruleLines, line)
  const text = message || 'The mail server refused the filters.'
  if (i < 0) return new BoomailError('SIEVE_ERROR', text, { detail: { line } })
  return new BoomailError('SIEVE_ERROR', `Rule ${i + 1}: ${text}`, { field: `rules[${i}]`, detail: { line } })
}
