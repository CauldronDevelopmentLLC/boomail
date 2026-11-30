// Address helpers for BmCombobox's wildcard entries such as *@jo.example.com.

export const isWildcard = value => typeof value === 'string' && value.startsWith('*@')
export const domainOf = value => String(value).slice(String(value).lastIndexOf('@') + 1)

// Characters allowed in the name part (RFC 5322 dot-atom).
export function cleanLocal(text) {
  return String(text).split('@')[0].replace(/[^A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]/g, '')
}

// The entry index and name part that a complete address matches, or null.
export function matchEntry(entries, address) {
  if (!address) return null
  const a = address.toLowerCase()
  // An exact value, also "*@b.c" for a wildcard entry with an empty name part.
  const exact = entries.findIndex(e => e.value.toLowerCase() === a)
  if (exact >= 0) return { index: exact, local: '' }
  const at = a.lastIndexOf('@')
  if (at <= 0) return null
  const domain = a.slice(at + 1)
  const wild = entries.findIndex(e => isWildcard(e.value) && domainOf(e.value).toLowerCase() === domain)
  return wild >= 0 ? { index: wild, local: address.slice(0, at) } : null
}
