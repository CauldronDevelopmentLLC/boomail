// A login may be a full address or a bare user name, as with SquirrelMail's
// vlogin plugin. A bare name gets the domain of the site the user is on: the
// Host header (Apache passes it with ProxyPreserveHost On), lowercased,
// without a port and without a leading "www.", "webmail." or "mail.".
// X-Forwarded-Host is never used. When the host gives no usable domain (an
// IP address, localhost, a name without a dot, or no Host), runtime config
// loginDomain is used; without it the user must type the full address.

import * as s from '#shared/schema.js'
import { BoomailError } from '#shared/errors.js'
import { normalizeLogin } from '#shared/prefs/index.js'

export const FULL_ADDRESS_NEEDED = 'Type your full email address.'

const PREFIXES = ['www.', 'webmail.', 'mail.']

// The site's mail domain from a Host header value, or '' when it has none.
export function domainFromHost(host) {
  let h = String(host ?? '').trim().toLowerCase()
  if (!h || h.startsWith('[')) return '' // empty, or an IPv6 literal
  h = h.replace(/:\d*$/, '').replace(/\.$/, '')
  if (!h || h === 'localhost' || h.endsWith('.localhost')) return ''
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':')) return '' // IP literal
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) return ''
  for (const p of PREFIXES) {
    if (h.startsWith(p) && h.slice(p.length).includes('.')) {
      h = h.slice(p.length)
      break
    }
  }
  return h
}

// The full lowercase login address. Throws BAD_REQUEST (field email).
export function fullLogin(login, { host, loginDomain } = {}) {
  const raw = String(login ?? '').trim()
  let address
  if (raw.includes('@')) {
    address = normalizeLogin(raw)
  } else {
    const domain = domainFromHost(host) || String(loginDomain || '').trim().toLowerCase().replace(/^@/, '')
    if (!domain) throw new BoomailError('BAD_REQUEST', FULL_ADDRESS_NEEDED, { field: 'email' })
    address = normalizeLogin(`${raw}@${domain}`)
  }
  if (!s.isEmail(address)) throw new BoomailError('BAD_REQUEST', FULL_ADDRESS_NEEDED, { field: 'email' })
  return address
}
