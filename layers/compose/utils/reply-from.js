// The user's From entries (prefs section "identities") and how compose picks
// one. An entry is a fixed address (joe@example.com) or a wildcard
// (*@jo.example.com) whose name part the user types.
//
// Reply rule (plan #spec-compose): check the original's To, Cc, X-Original-To
// and Delivered-To, in that order. The first address that matches an entry is
// used exactly, with that entry's name and signature. Else the default entry.

export const isWildcardEmail = email => typeof email === 'string' && email.startsWith('*@')
export const wildcardDomain = email => (isWildcardEmail(email) ? email.slice(2).toLowerCase() : '')

const lower = a => String(a || '').trim().toLowerCase()
const domainOf = a => lower(a).split('@').pop()

// Does an address belong to one entry? A wildcard matches any name part in
// its exact domain (not subdomains).
export function identityMatches(identity, address) {
  const a = lower(address)
  if (!a.includes('@')) return false
  if (isWildcardEmail(identity.email)) {
    const local = a.slice(0, a.lastIndexOf('@'))
    return local.length > 0 && domainOf(a) === wildcardDomain(identity.email)
  }
  return lower(identity.email) === a
}

// Index of the default entry: the one marked default, else the first.
export function defaultIdentityIndex(identities) {
  const i = identities.findIndex(x => x.default)
  return i >= 0 ? i : 0
}

// The entry for one address. Fixed entries win over wildcards.
export function findIdentity(identities, address) {
  const fixed = identities.findIndex(x => !isWildcardEmail(x.email) && identityMatches(x, address))
  if (fixed >= 0) return fixed
  return identities.findIndex(x => isWildcardEmail(x.email) && identityMatches(x, address))
}

// candidates: addresses in rule order (To, Cc, X-Original-To, Delivered-To).
// Returns { index, address } for the first match, or null.
export function matchReplyFrom(identities, candidates) {
  for (const c of candidates) {
    const address = typeof c === 'string' ? c : c?.address
    if (!address) continue
    const index = findIdentity(identities, address)
    if (index >= 0) return { index, address: address.trim() }
  }
  return null
}

// The candidates from a read message, in rule order.
export function replyCandidates(m) {
  return [...(m.to || []), ...(m.cc || []), ...(m.xOriginalTo || []), ...(m.deliveredTo || [])].map(a => a.address)
}

// Is the address the user's own (an entry or the login)?
export function isOwnAddress(identities, address, user = '') {
  if (user && lower(user) === lower(address)) return true
  return findIdentity(identities, address) >= 0
}

// The From address for an entry. A fixed entry is itself. A wildcard takes
// the name part the user typed, or "" when it is empty.
export function identityAddress(identity, namePart = '') {
  if (!isWildcardEmail(identity.email)) return identity.email
  const local = String(namePart || '').trim()
  return local ? `${local}@${wildcardDomain(identity.email)}` : ''
}

// The name part of an address for a wildcard entry, or "".
export function wildcardNamePart(identity, address) {
  if (!isWildcardEmail(identity.email) || !identityMatches(identity, address)) return ''
  const a = String(address).trim()
  return a.slice(0, a.lastIndexOf('@'))
}

// The login address as an entry, for a user who has no addresses yet (no
// name or signature unless given).
export function fallbackIdentities(identities, user, name = '', signature = '') {
  if (identities && identities.length) return identities
  return [{ name, email: user, replyTo: '', signature, default: true }]
}
