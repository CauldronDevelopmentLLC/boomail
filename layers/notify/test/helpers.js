// Test helpers for the notify layer: a MailStore stub with a watch() the
// test can drive, and an SSE frame parser.

import { checkEvent } from '#shared/events.js'

export function summaryRow(uid, { from = { name: 'Ann Example', address: 'ann@example.com' }, subject = 'Hello' } = {}) {
  const f = { seen: false, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }
  return { uid, from: from ? [from] : [], to: [], cc: [], subject, date: '2026-11-01T10:00:00Z', size: 100, flags: f, depth: 0 }
}

// counts: { total, unseen } that status() returns. rows: listMessages rows.
export function watchableStore({ counts = { total: 10, unseen: 2 }, rows = [] } = {}) {
  const listeners = []
  const stops = []
  const state = { counts, rows, watchCalls: 0, failWatch: false }
  const impl = {
    status: async () => ({ ...state.counts, uidValidity: 1, uidNext: 100 }),
    listMessages: async () => ({ uidValidity: 1, total: state.rows.length, messages: state.rows }),
    watch: async (folder, listener) => {
      state.watchCalls++
      if (state.failWatch) throw new Error('IDLE failed')
      listeners.push(listener)
      const stop = () => { stops.push(folder); listeners.splice(listeners.indexOf(listener), 1) }
      return { stop }
    }
  }
  const fire = change => { for (const l of [...listeners]) l(change) }
  return { impl, state, listeners, stops, fire }
}

// Splits SSE text into { event, data } frames and ": ping" comments.
// Checks each event against shared/events.js.
export function parseFrames(text) {
  const out = []
  for (const block of text.split('\n\n')) {
    if (!block.trim()) continue
    if (block.startsWith(':')) { out.push({ comment: block.slice(1).trim() }); continue }
    if (block.startsWith('retry:')) { out.push({ retry: Number(block.slice(6)) }); continue }
    const name = /^event: (.*)$/m.exec(block)?.[1]
    const data = /^data: (.*)$/m.exec(block)?.[1]
    const parsed = JSON.parse(data)
    const r = checkEvent(name, parsed)
    if (!r.ok) throw new Error(`Bad ${name} frame: ${JSON.stringify(r.errors)}`)
    out.push({ event: name, data: parsed })
  }
  return out
}

export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms))
