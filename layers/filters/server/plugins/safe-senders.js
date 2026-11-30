// Collects the people a user writes to into their safe senders
// (lib/safe.js): after each send from boomail, and at each login a scan of
// Sent and its subfolders for mail that came in since the last scan (mail
// sent from phones and other mail programs lands there too).

import { getCore, onSessionStart, onMailSent } from '#layers/core/server/lib/core.js'
import { expand, ownAddresses } from '#shared/prefs/identities.js'
import { scanSent, rememberSent } from '../../lib/safe.js'

// The scan waits a little, so the first pages after login load first.
export const SCAN_DELAY_MS = 5000

function forSession(id) {
  const { sessions, prefs } = getCore()
  const rec = sessions.get(id)
  if (!rec) return null
  const ids = expand(prefs.read(rec.user).identities)
  return {
    user: rec.user,
    store: sessions.adapter(rec, 'mailStore'),
    sieve: sessions.adapter(rec, 'sieve'),
    own: ownAddresses(rec.user, ids.map(i => i.email))
  }
}

const fail = what => err => console.error(`filters: ${what} failed`, err?.message || err)

export default defineNitroPlugin(() => {
  onSessionStart(({ id }) => {
    const timer = setTimeout(() => {
      const s = forSession(id)
      if (s) scanSent(s.store, s.sieve, s.user, s.own).catch(fail('scanning Sent for safe senders'))
    }, SCAN_DELAY_MS)
    timer.unref?.()
  })
  onMailSent(({ sessionId, addresses }) => {
    const s = forSession(sessionId)
    if (s) rememberSent(s.sieve, s.user, addresses, s.own).catch(fail('adding safe senders'))
  })
})
