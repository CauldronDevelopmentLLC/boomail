// propose_moves: shows a moves card. Targets must be existing folders that
// hold mail. Refs are resolved to folder, uid, uidValidity, subject, from and
// date; refs that are gone (or whose folder changed) are left out and named
// in the note. Nothing moves until the user accepts.

import { BoomailError } from '#shared/errors.js'
import { MAX_MOVES } from '#shared/ai-tools.js'
import { ACT_PROPOSAL_NOTE, actCut, actAddress, actProposalId, actRef } from './common.js'

const list = (items, max = 5) => items.slice(0, max).join(', ') + (items.length > max ? ` and ${items.length - max} more` : '')

async function resolve(mailStore, folder, wanted) {
  try {
    const res = await mailStore.summaries(folder, wanted.map(w => w.uid))
    const byUid = new Map(res.messages.map(m => [m.uid, m]))
    return wanted.map(w => (res.uidValidity === w.uidValidity ? byUid.get(w.uid) || null : null))
  } catch (e) {
    if (e?.code === 'NOT_FOUND') return wanted.map(() => null)
    throw e
  }
}

export default {
  name: 'propose_moves',
  async run(ctx, { moves }) {
    if (moves.length > MAX_MOVES) throw new BoomailError('BAD_REQUEST', `At most ${MAX_MOVES} moves per card.`, { field: 'moves' })
    const tree = await ctx.mailStore.listFolders()
    const targets = new Set(tree.folders.filter(f => !f.noSelect).map(f => f.path))
    const unknown = [...new Set(moves.map(m => m.target).filter(t => !targets.has(t)))]
    if (unknown.length) {
      throw new BoomailError('BAD_REQUEST', `Not an existing folder: ${list(unknown.map(t => JSON.stringify(t)))}. ` +
        'Use folder paths from list_folders.', { field: 'moves' })
    }

    // One entry per ref, the first wins; moves to the folder it is in are dropped.
    const seen = new Set(), sameFolder = [], byFolder = new Map()
    const items = []
    moves.forEach((m, i) => {
      if (seen.has(m.ref)) return
      seen.add(m.ref)
      const r = actRef(m.ref, `moves[${i}].ref`)
      if (r.folder === m.target) { sameFolder.push(m.ref); return }
      const item = { ...m, ...r, row: null }
      items.push(item)
      if (!byFolder.has(r.folder)) byFolder.set(r.folder, [])
      byFolder.get(r.folder).push(item)
    })
    for (const [folder, group] of byFolder) {
      const rows = await resolve(ctx.mailStore, folder, group)
      group.forEach((item, i) => { item.row = rows[i] })
    }
    const stale = items.filter(i => !i.row).map(i => i.ref)
    const out = items.filter(i => i.row).map(i => ({
      ref: i.ref,
      folder: i.folder,
      uid: i.uid,
      uidValidity: i.uidValidity,
      subject: actCut(i.row.subject, 2000),
      from: actCut(i.row.from.map(actAddress).join(', '), 1000),
      date: i.row.date,
      target: i.target,
      reason: actCut(i.reason, 300)
    }))
    if (!out.length) {
      const why = stale.length ? `These messages are gone or their folder changed: ${list(stale)}. List or search again.` : 'Every message is already in its target folder.'
      throw new BoomailError('NOT_FOUND', why, { field: 'moves' })
    }
    const id = actProposalId()
    ctx.emit('proposal', { proposal: { kind: 'moves', id, moves: out } })
    let note = ACT_PROPOSAL_NOTE
    if (stale.length) note += ` Left out (gone or folder changed): ${list(stale, 3)}.`
    if (sameFolder.length) note += ` Already in the target: ${sameFolder.length}.`
    return { proposal: id, kind: 'moves', note: actCut(note, 300), count: out.length }
  }
}
