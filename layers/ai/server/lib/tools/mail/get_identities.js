// get_identities: the user's From addresses and wildcards (prefs section
// identities), and the login when the list does not hold it. Exactly one is
// the default: the marked one, else the first.

import { identitiesOf } from './helpers.js'

// local@domain with a dot inside the domain; no regex that can backtrack.
const PART = /^[^\s@<>()",;:]+$/
const isEmail = (e, wildcard) => {
  const at = e.indexOf('@')
  const local = e.slice(0, at), domain = e.slice(at + 1)
  const dot = domain.indexOf('.')
  return at > 0 && (wildcard ? local === '*' : PART.test(local)) && PART.test(domain) && dot > 0 && dot < domain.length - 1
}
const EMAIL = { test: e => isEmail(String(e), false) }
const WILDCARD = { test: e => isEmail(String(e), true) }

export default {
  name: 'get_identities',
  async run(ctx) {
    const list = identitiesOf(ctx)
      .filter(i => EMAIL.test(i.email) || WILDCARD.test(i.email))
      .map(i => ({ email: i.email, name: String(i.name || '').slice(0, 200), default: !!i.default, wildcard: i.email.startsWith('*@') }))
    const login = String(ctx.session?.user || '').toLowerCase()
    if (EMAIL.test(login) && !list.some(a => a.email.toLowerCase() === login)) {
      list.push({ email: login, name: '', default: false, wildcard: false })
    }
    const main = list.findIndex(a => a.default)
    const addresses = list.slice(0, 200).map((a, i) => ({ ...a, default: i === (main >= 0 ? main : 0) }))
    return { addresses }
  }
}
