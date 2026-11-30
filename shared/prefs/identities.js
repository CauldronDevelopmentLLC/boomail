// Prefs section "identities": the user's own From addresses (Options, layer
// options). Each address has its own name, signature and Reply-To (user
// decision). An address can be a wildcard such as *@jo.example.com; in
// compose the user types the name before the @. Exactly one address should
// have default: true; code treats the first as the default when none has it.
// A new user starts with no addresses; core then offers the login address.
//
// Code that needs one flat object per address (compose, read receipts) calls
// expand(section), which returns the shape `identity` below. The compose API
// sends that shape.

import * as s from '../schema.js'

export const SECTION = 'identities'
export const OWNER = 'options'

export const address = s.object({
  email: s.email({ wildcard: true }),
  name: s.optional(s.string({ max: 200 }), ''),
  signature: s.optional(s.string({ max: 20000 }), ''),
  replyTo: s.optional(s.email({ empty: true }), ''),
  default: s.optional(s.boolean(), false)
})

export const schema = s.object({
  addresses: s.optional(s.array(address, { max: 50 }), [])
})

export const defaults = () => ({ addresses: [] })

// One From identity, as compose and the compose API use it.
export const identity = s.object({
  name: s.string({ max: 200 }),
  email: s.email({ wildcard: true }),
  replyTo: s.optional(s.email({ empty: true }), ''),
  signature: s.optional(s.string({ max: 20000 }), ''),
  default: s.optional(s.boolean(), false)
})

// The section as one identity per address.
export function expand(section) {
  return migrate(section).addresses.map(a => ({
    name: a.name || '', email: a.email, replyTo: a.replyTo || '', signature: a.signature || '', default: !!a.default
  }))
}

// The default address's name, else the first address's, else "".
export function displayName(section) {
  const list = migrate(section).addresses
  const main = list.find(a => a && a.default) || list[0]
  return main?.name || ''
}

const entry = (a, name = '', signature = '') => ({
  email: a.email,
  name: typeof a.name === 'string' && a.name ? a.name : name,
  signature: typeof a.signature === 'string' && a.signature ? a.signature : signature,
  replyTo: a.replyTo || '',
  default: !!a.default
})

// Older shapes become the current one. Anything else passes through.
//   - An array of identities, each with its own name and signature (the
//     first shape): one address per identity, keeping its name and signature.
//   - { name, signature, addresses } (one name and signature for every
//     address): the shared name and signature go to each address that has
//     none of its own.
export function migrate(section) {
  if (Array.isArray(section)) {
    return { addresses: section.filter(i => i && i.email).map(i => entry(i)) }
  }
  if (!section || typeof section !== 'object') return defaults()
  if (!('name' in section) && !('signature' in section)) return { ...defaults(), ...section }
  const { name, signature, ...rest } = section
  const list = Array.isArray(rest.addresses) ? rest.addresses : []
  return {
    ...defaults(),
    ...rest,
    addresses: list.map(a => (a && typeof a === 'object' && a.email !== undefined
      ? entry(a, typeof name === 'string' ? name : '', typeof signature === 'string' ? signature : '')
      : a))
  }
}

// A test for the user's own addresses: the login, and every From address
// ("*@example.com" covers that whole domain, not its subdomains).
//   const mine = ownAddresses(user, expand(identities).map(i => i.email))
//   mine('ann@example.com') or mine({ address: 'ann@example.com' })
export function ownAddresses(user, emails = []) {
  const low = v => String(v ?? '').toLowerCase()
  const exact = new Set([user, ...emails].filter(Boolean).map(low).filter(e => !e.startsWith('*@')))
  const domains = new Set(emails.filter(e => e && String(e).startsWith('*@')).map(e => low(e).slice(2)))
  return a => {
    const s = low(typeof a === 'object' && a ? a.address : a)
    return !!s && (exact.has(s) || domains.has(s.slice(s.lastIndexOf('@') + 1)))
  }
}
