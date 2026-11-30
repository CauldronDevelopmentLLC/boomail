// Plain helpers for the AI pane (no Vue): numbers, cost, dates, the context
// chips and the context the pane sends.

import { parseRef } from '#shared/ai-tools.js'
import { emptyContext } from '#shared/page-context.js'

// The context meter turns to the warning color here (percent of the limit),
// where autoCompact also compacts (plan #ai-decisions).
export const WARN_AT = 80

const fmt = (tag, opts) => {
  try {
    return new Intl.NumberFormat(tag || 'en', opts)
  } catch {
    return new Intl.NumberFormat('en', opts)
  }
}

// 3210 -> "3,210" in English.
export function formatCount(n, tag) {
  return fmt(tag, { maximumFractionDigits: 0 }).format(Number(n) || 0)
}

// USD cost: "$0.0005" under a dollar, "$1.25" above. null: ''.
export function formatCost(cost, tag) {
  if (cost === null || cost === undefined || Number.isNaN(Number(cost))) return ''
  const v = Number(cost)
  const digits = v === 0 || v >= 1 ? 2 : 4
  const out = fmt(tag, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits })
  if (v > 0 && v < 0.0001) return `< ${out.format(0.0001)}`
  return out.format(v)
}

// The context meter's percent: "0.3", "42", "100".
export function formatPercent(p, tag) {
  const v = Number(p) || 0
  return fmt(tag, { maximumFractionDigits: v < 10 ? 1 : 0 }).format(v)
}

// The short date of a citation chip: "16 Nov" this year, else "16 Nov 2025".
export function formatShortDate(iso, tag, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const opts = { day: 'numeric', month: 'short' }
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric'
  try {
    return new Intl.DateTimeFormat(tag || 'en', opts).format(d)
  } catch {
    return new Intl.DateTimeFormat('en', opts).format(d)
  }
}

// When a saved chat was last used: the time today ("14:05"), else the
// short date ("16 Nov", "16 Nov 2025").
export function formatChatDate(iso, tag, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (d.toDateString() !== now.toDateString()) return formatShortDate(iso, tag, now)
  const opts = { hour: 'numeric', minute: '2-digit' }
  try {
    return new Intl.DateTimeFormat(tag || 'en', opts).format(d)
  } catch {
    return new Intl.DateTimeFormat('en', opts).format(d)
  }
}

// "Ann Example <ann@example.com>" -> "Ann Example"; a bare address stays.
export function senderName(from) {
  if (Array.isArray(from)) {
    const a = from[0]
    return a ? (a.name || a.address || '') : ''
  }
  const text = String(from || '').trim()
  const m = /^"?([^"<]*?)"?\s*<([^>]+)>$/.exec(text)
  if (m) return m[1].trim() || m[2].trim()
  return text
}


// Splits Markdown text at [[ref]] citations, for tests and for the refs a
// text cites: [{ text } | { ref }].
const CITE = /\[\[([^\]\n]{5,1100})\]\]/g

export function citedRefs(text) {
  const out = []
  for (const m of String(text || '').matchAll(CITE)) if (parseRef(m[1]) && !out.includes(m[1])) out.push(m[1])
  return out
}

// The context chips for a page-context snapshot. Each chip has a key (the
// part it stands for), a sig (the value it stands for, so a removed chip
// comes back when the page shows something else), a label key and params.
export function contextChips(snap) {
  const chips = []
  if (!snap) return chips
  if (snap.draft) chips.push({ key: 'draft', sig: `draft:${snap.draft.mode}:${snap.draft.source ? `${snap.draft.source.folder}/${snap.draft.source.uid}` : ''}`, label: 'ai.pane.chip.draft', params: {} })
  if (snap.message) chips.push({ key: 'message', sig: `message:${snap.message.folder}/${snap.message.uid}`, label: 'ai.pane.chip.message', params: {} })
  if (snap.selection?.length) {
    chips.push({
      key: 'selection',
      sig: `selection:${snap.selection.map(r => `${r.folder}/${r.uid}`).join(',')}`,
      label: 'ai.pane.chip.selection',
      params: { n: snap.selection.length }
    })
  }
  if (snap.folder) chips.push({ key: 'folder', sig: `folder:${snap.folder}`, label: 'ai.pane.chip.folder', params: { folder: snap.folder } })
  return chips
}

// The context to send: the snapshot without the parts whose chips the user
// removed (dropped: a Set of chip sigs).
export function contextToSend(snap, dropped = new Set()) {
  const out = { ...emptyContext(), ...(snap || {}) }
  for (const chip of contextChips(snap)) {
    if (!dropped.has(chip.sig)) continue
    if (chip.key === 'folder') out.folder = ''
    if (chip.key === 'selection') out.selection = []
    if (chip.key === 'message') out.message = null
    if (chip.key === 'draft') out.draft = null
  }
  return out
}

// A new chat id: letters, digits, _ and - (shared/api/common.js id).
export function newChatId() {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}
