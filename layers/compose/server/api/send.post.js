// POST /api/send: build MIME, submit over SMTP AUTH with envelope sender =
// From, then append to Sent, delete the draft, flag the source and remove the
// uploads. Nothing goes to Sent when SMTP fails. Each user can send to at
// most 200 recipients per hour (lib/send-limit.js); a send past that is
// refused before anything goes out.

import { send } from '#shared/api/compose.js'
import { BoomailError, isBoomailError } from '#shared/errors.js'
import { expand } from '#shared/prefs/identities.js'
import {
  parseAddresses, checkFrom, specialFolders, loadAttachments, checkSize, build,
  purgeCopies, requireFrom
} from '../lib/message.js'
import { sendLimiter } from '../lib/send-limit.js'

const SOURCE_FLAG = { reply: 'answered', 'reply-all': 'answered', forward: 'forwarded', 'forward-attachment': 'forwarded' }

export default defineApiRoute(send, async ({ event, session, body }) => {
  const { draftId, message } = body
  requireFrom(message.from)
  // The From header's display name is the chosen address's name.
  const identity = checkFrom(expand(usePrefs(event, 'identities').get()), message.from, session.user)
  const rcpt = {
    to: parseAddresses(message.to, 'to'),
    cc: parseAddresses(message.cc, 'cc'),
    bcc: parseAddresses(message.bcc, 'bcc')
  }
  const all = [...rcpt.to, ...rcpt.cc, ...rcpt.bcc].map(a => a.address)
  if (!all.length) throw new BoomailError('BAD_REQUEST', 'Add at least one recipient.', { field: 'to' })

  const uploads = useUploads(event)
  const attachments = loadAttachments(uploads, message.attachments)
  checkSize(message, attachments)

  const recipients = [...new Map(all.map(a => [a.toLowerCase(), a])).values()]
  const release = sendLimiter.reserve(session.user, recipients.length)
  let raw, messageId
  try {
    ({ raw, messageId } = await build(message, { identity, attachments }))
    await useSubmitter(event).send({ from: message.from, to: recipients, raw })
  } catch (err) {
    release() // nothing went out
    throw explain(err, message.from, rcpt)
  }

  // The message is sent. The steps below must not turn that into an error.
  const store = useMailStore(event)
  const folders = await specialFolders(store)
  await quietly(() => store.appendMessage(folders.sent, raw, { flags: ['seen'] }))
  await purgeCopies(store, folders, session, draftId, message.source)
  const flag = message.source && SOURCE_FLAG[message.source.mode]
  if (flag) await quietly(() => store.setFlags(message.source.folder, [message.source.uid], { add: [flag] }))
  for (const id of message.attachments) await quietly(() => uploads.remove(id))
  // The filters layer adds the recipients to the user's safe senders.
  await quietly(() => noteSent(event, recipients))

  return { messageId }
})

async function quietly(fn) {
  try {
    await fn()
  } catch {
    // Ignore: the send already worked.
  }
}

// Say which address the mail server refused, and why.
function explain(err, from, rcpt) {
  if (!isBoomailError(err)) return err
  const reply = typeof err.detail?.reply === 'string' ? err.detail.reply.trim() : ''
  const why = reply ? ` The server said: ${reply.slice(0, 500)}` : ''
  const info = address => ({ ...(address ? { address: address.slice(0, 500) } : {}), ...(reply ? { reply: reply.slice(0, 500) } : {}) })
  if (err.code === 'SENDER_REFUSED') {
    return new BoomailError('SENDER_REFUSED',
      `The mail server refused to send from ${from}. Your login does not own this address.${why}`,
      { field: 'from', detail: err.detail, info: info(String(from || '')) })
  }
  if (err.code === 'RECIPIENT_REFUSED') {
    const address = String(err.detail?.address || '')
    const field = ['to', 'cc', 'bcc'].find(f => rcpt[f].some(a => a.address.toLowerCase() === address.toLowerCase())) || err.field || 'to'
    const who = address || 'a recipient'
    return new BoomailError('RECIPIENT_REFUSED', `The mail server refused ${who}. Nothing was sent.${why}`, { field, detail: err.detail, info: info(address) })
  }
  if (err.code === 'TOO_LARGE') {
    return new BoomailError('TOO_LARGE', 'The mail server says the message is too large. Remove some attachments.', { field: 'attachments' })
  }
  return err
}
