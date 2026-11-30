// POST /api/mdn: send a read receipt for a message and set $MDNSent.
// The reader calls it only when the user clicks Send receipt.

import { mdn } from '#shared/api/mail.js'
import { BoomailError } from '#shared/errors.js'
import { expand } from '#shared/prefs/identities.js'
import { buildMessage } from './message/-message.js'
import { buildMdn, pickSender } from './message/-mdn.js'

export default defineApiRoute(mdn, async ({ event, session, body }) => {
  const store = useMailStore(event)
  const fetched = await store.fetchMessage(body.folder, body.uid)
  const msg = await buildMessage({ folder: body.folder, fetched })
  if (!msg.mdn) {
    const why = msg.flags.mdnSent ? 'A receipt was already sent for this message.' : 'This message does not ask for a receipt.'
    throw new BoomailError('BAD_REQUEST', why)
  }
  const from = pickSender(expand(usePrefs(event, 'identities').get()), [...msg.to, ...msg.cc], session.user)
  const { raw, to } = buildMdn({ msg, from })
  await useSubmitter(event).send({ from: from.address, to: [to], raw })
  await store.setFlags(body.folder, [body.uid], { add: ['mdnSent'] })
  return null
})
