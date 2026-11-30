// Filter rules (layer filters). The rules JSON sits in a "# boomail-rules:"
// comment at the top of the user's Sieve script "boomail". The server writes
// the script from it and never parses Sieve. First match wins.

import * as s from '../schema.js'
import { endpoint, folderPath } from './common.js'

export const FIELDS = Object.freeze(['from', 'to', 'cc', 'tocc', 'subject', 'header', 'body'])

export const rule = s.object({
  field: s.oneOf(FIELDS),
  header: s.optional(s.string({ min: 1, max: 200, pattern: /^[\x21-\x39\x3b-\x7e]+$/ })), // only for field "header"
  value: s.string({ min: 1, max: 1000 }),
  folder: folderPath
})

export const rules = s.array(rule, { max: 5000 })

export const get = endpoint({
  id: 'filters.get', method: 'GET', path: '/api/filters', layer: 'filters',
  doc: 'The rules. readOnly is true when the active script was edited elsewhere (no boomail-rules comment); script then holds it.',
  response: s.object({
    readOnly: s.boolean(),
    rules,
    script: s.nullable(s.string({ max: 1048576 }))
  })
})

export const put = endpoint({
  id: 'filters.put', method: 'PUT', path: '/api/filters', layer: 'filters',
  doc: 'Save the rules: generate the script, then CHECKSCRIPT, PUTSCRIPT and SETACTIVE. ' +
    'SIEVE_ERROR names the rule as field "rules[n]" when known. SIEVE_READONLY when the script was edited elsewhere.',
  body: s.object({ rules, replace: s.optional(s.boolean(), false) }), // replace: overwrite an active script edited elsewhere (user confirmed)
  response: s.object({ rules })
})

// Safe senders (plan "Spam whitelists"): mail from these skips Spam; the
// user's own filters still apply. entries: what the user listed (an address
// or @domain). contacts: people the user wrote to, added by boomail; a save
// may only remove from it. Stored in the personal Sieve script
// "boomail-safe" (shared/safe-senders.js).
const entry = s.string({ min: 1, max: 320 })
const safeLists = s.object({
  entries: s.array(entry, { max: 2000 }),
  contacts: s.array(entry, { max: 10000 })
})

export const safeGet = endpoint({
  id: 'filters.safeGet', method: 'GET', path: '/api/filters/safe', layer: 'filters',
  doc: 'The safe senders: the user\'s list and the people they wrote to.',
  response: safeLists
})

export const safePut = endpoint({
  id: 'filters.safePut', method: 'PUT', path: '/api/filters/safe', layer: 'filters',
  doc: 'Save the safe senders. entries are normalised (address, or @domain); BAD_REQUEST names entries[n]. contacts can only lose people.',
  body: safeLists,
  response: safeLists
})
