// propose_draft: shows a draft card. For reply, replyAll and forward it reads
// the original's headers to fill In-Reply-To and References, and the subject
// and recipients when the model left them empty. Nothing is saved or sent.

import { BoomailError } from '#shared/errors.js'
import { draftProposal } from '#shared/ai-tools.js'
import { check } from '#shared/schema.js'
import {
  ACT_PROPOSAL_NOTE, actBareAddress, actCut, actFlatAddresses, actAddress, actProposalId, actReadHeaders, actUserAddresses
} from './common.js'

const PREFIX = { reply: 'Re: ', replyAll: 'Re: ', forward: 'Fwd: ' }
const HAS_PREFIX = { reply: /^\s*(re|aw|sv|vs|antw|r)\s*:/i, replyAll: /^\s*(re|aw|sv|vs|antw|r)\s*:/i, forward: /^\s*(fwd?|wg|tr|rv|i)\s*:/i }

// The From the model asked for, checked against the user's identities.
function pickFrom(ctx, from) {
  if (!from || !from.trim()) return ''
  const addr = actBareAddress(from)
  const mine = actUserAddresses(ctx)
  if (addr && mine.isOwn(addr)) return addr
  const list = [...new Set([mine.user, ...mine.emails].filter(Boolean))].join(', ')
  throw new BoomailError('BAD_REQUEST', `From must be one of the user's addresses (${actCut(list, 400)}), or left out.`, { field: 'from' })
}

function uniqueRecipients(list, isOwn, skip = new Set()) {
  const out = []
  for (const a of list) {
    const key = a.address.toLowerCase()
    if (skip.has(key) || isOwn(key)) continue
    skip.add(key)
    out.push(actCut(actAddress(a), 1000))
  }
  return out
}

function defaults(mode, orig, isOwn) {
  const from = actFlatAddresses(orig.from)
  const replyTo = actFlatAddresses(orig.replyTo)
  const to = actFlatAddresses(orig.to)
  const cc = actFlatAddresses(orig.cc)
  if (mode === 'forward') return { to: [], cc: [] }
  // An answer to the user's own mail goes to its recipients again.
  const fromMe = from.length && from.every(a => isOwn(a.address))
  const primary = fromMe ? to : (replyTo.length ? replyTo : from)
  const seen = new Set()
  const outTo = uniqueRecipients(primary, isOwn, seen)
  if (mode === 'reply') return { to: outTo, cc: [] }
  return { to: [...outTo, ...uniqueRecipients(fromMe ? [] : to, isOwn, seen)], cc: uniqueRecipients(cc, isOwn, seen) }
}

export default {
  name: 'propose_draft',
  async run(ctx, args) {
    const { mode } = args
    const from = pickFrom(ctx, args.from)
    let to = (args.to || []).map(String)
    let cc = (args.cc || []).map(String)
    let subject = String(args.subject ?? '')
    let ref = null, inReplyTo = null, references = []
    if (mode !== 'new') {
      if (!args.ref) throw new BoomailError('BAD_REQUEST', `Mode ${mode} needs the ref of the message it answers or forwards.`, { field: 'ref' })
      const orig = await actReadHeaders(ctx.mailStore, args.ref)
      ref = args.ref
      const { isOwn } = actUserAddresses(ctx)
      const d = defaults(mode, orig, isOwn)
      if (!to.length) to = d.to
      if (!cc.length) cc = d.cc
      if (!subject.trim()) subject = HAS_PREFIX[mode].test(orig.subject) ? orig.subject : PREFIX[mode] + orig.subject
      if (mode !== 'forward' && orig.messageId) {
        inReplyTo = actCut(orig.messageId, 2000)
        const chain = orig.references.length ? orig.references : (orig.inReplyTo ? [orig.inReplyTo] : [])
        references = [...chain.filter(r => r !== orig.messageId), orig.messageId].slice(-100).map(r => actCut(r, 2000))
      }
    }
    const proposal = {
      kind: 'draft',
      id: actProposalId(),
      mode,
      ref,
      from,
      to: to.slice(0, 100),
      cc: cc.slice(0, 100),
      subject: actCut(subject.replace(/[\r\n]+/g, ' '), 2000),
      body: String(args.body ?? ''),
      inReplyTo,
      references
    }
    const r = check(draftProposal, proposal)
    if (!r.ok) {
      const e = r.errors[0]
      throw new BoomailError('BAD_REQUEST', `The draft is not valid: ${e.path || 'draft'} ${e.message}`, { field: e.path || undefined })
    }
    ctx.emit('proposal', { proposal: r.value })
    return { proposal: proposal.id, kind: 'draft', note: ACT_PROPOSAL_NOTE }
  }
}
