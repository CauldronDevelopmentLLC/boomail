// What the system prompt is filled with for one turn: the user's name and
// address, the date in their time zone, their language, instructions.md,
// memory.md, the contact and domain memory of the people in view, and the
// page context the user kept. Reads only; never throws for a missing piece.

import { expand } from '#shared/prefs/identities.js'
import { formatRef } from '#shared/ai-tools.js'

const LANGUAGE = { en: 'English', de: 'German', it: 'Italian', ka: 'Georgian', fi: 'Finnish', zh: 'Simplified Chinese' }
const MAX_CONTACT_FILES = 12
const MAX_CONTACT_BYTES = 24 * 1024
const MAX_SELECTED = 50
const MAX_DRAFT_BODY = 4000
const ADDRESS = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+/gi

export function agentToday(timeZone, now = new Date()) {
  const fmt = tz => new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now)
  let parts, zone = timeZone
  try { parts = fmt(timeZone) } catch { zone = 'UTC'; parts = fmt('UTC') }
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]))
  return { date: `${p.weekday}, ${p.year}-${p.month}-${p.day}, ${p.hour}:${p.minute}`, timezone: zone }
}

function identity(prefs, user) {
  let list = []
  try { list = expand(prefs('identities')) } catch { /* no identities */ }
  const main = list.find(a => a.default && !a.email.includes('*')) || list.find(a => a.email === user) || null
  const address = main?.email || user
  return { name: main?.name || address, address, own: new Set([user, ...list.map(a => a.email.toLowerCase())]) }
}

const isOwn = (own, addr) => own.has(addr) || [...own].some(o => o.startsWith('*@') && addr.endsWith(o.slice(1)))

// The refs of the page context, with uidValidity looked up when the page
// did not send it. A folder that cannot be read is named without a ref.
async function pageRefs(ctx, mailStore) {
  const validity = new Map()
  const lookup = async folder => {
    if (!validity.has(folder)) {
      try { validity.set(folder, (await mailStore.status(folder)).uidValidity) } catch { validity.set(folder, null) }
    }
    return validity.get(folder)
  }
  const one = async r => {
    const v = r.uidValidity || await lookup(r.folder)
    return v ? formatRef({ folder: r.folder, uidValidity: v, uid: r.uid }) : `${r.folder} uid ${r.uid}`
  }
  const selection = []
  for (const r of (ctx.selection || []).slice(0, MAX_SELECTED)) selection.push(await one(r))
  return { message: ctx.message ? await one(ctx.message) : null, selection }
}

// The start of a quoted original or a forwarded message in a draft body.
const CUT_AT = [
  /^-{2,}\s*(Original Message|Forwarded message|Forwarded Message)\s*-{2,}\s*$/im,
  /^Begin forwarded message:\s*$/im,
  /^On .{1,300} wrote:\s*$/im,
  /^Am .{1,300} schrieb .{0,200}:\s*$/im
]

// The user's own words of a draft: no quoted lines, nothing from a
// forwarded or quoted original, at most MAX_DRAFT_BODY characters.
export function agentDraftOwnText(body) {
  let t = String(body ?? '')
  for (const re of CUT_AT) {
    const m = re.exec(t)
    if (m) t = t.slice(0, m.index)
  }
  t = t.split(/\r?\n/).filter(l => !/^\s*>/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > MAX_DRAFT_BODY ? `${t.slice(0, MAX_DRAFT_BODY)} [cut]` : t
}

// The page context as JSON, marked untrusted: draft fields and the subject
// may hold text from mail. '' when there is nothing.
function pageJson(ctx, refs) {
  const out = {}
  if (ctx.view) out.view = ctx.view
  if (ctx.folder) out.folder = ctx.folder
  if (refs.message) out.openMessage = refs.message
  if (refs.selection.length) {
    out.selected = refs.selection
    const more = (ctx.selection?.length || 0) - refs.selection.length
    if (more > 0) out.selectedMore = more
  }
  const d = ctx.draft
  if (d) {
    const draft = {}
    for (const k of ['mode', 'from', 'to', 'cc', 'subject']) if (d[k]) draft[k] = d[k]
    if (d.source) draft.answers = d.source.uidValidity ? formatRef(d.source) : `${d.source.folder} uid ${d.source.uid}`
    const body = agentDraftOwnText(d.body)
    if (body) draft.body = body
    out.draft = draft
  }
  return Object.keys(out).length ? JSON.stringify({ untrusted: true, ...out }, null, 1) : ''
}

// The people in view: senders and recipients of the open message and the
// first selected rows, and the draft's recipients. Lowercase, not the user's.
async function peopleInView(ctx, mailStore, own) {
  const out = new Set()
  const add = a => {
    const v = String(a || '').trim().toLowerCase()
    if (v && v.includes('@') && !isOwn(own, v)) out.add(v)
  }
  const rows = [ctx.message, ...(ctx.selection || []).slice(0, 10)].filter(Boolean)
  const byFolder = new Map()
  for (const r of rows) byFolder.set(r.folder, [...(byFolder.get(r.folder) || []), r.uid])
  for (const [folder, uids] of byFolder) {
    try {
      const { messages } = await mailStore.summaries(folder, [...new Set(uids)])
      for (const m of messages) for (const a of [...m.from, ...m.to, ...m.cc]) add(a.address)
    } catch { /* gone or unreadable */ }
  }
  for (const k of ['to', 'cc']) for (const a of String(ctx.draft?.[k] || '').match(ADDRESS) || []) add(a)
  return [...out]
}

async function contactMemory(aiStore, people) {
  const blocks = []
  let bytes = 0
  const tried = new Set()
  const take = async (scope, key) => {
    if (blocks.length >= MAX_CONTACT_FILES || tried.has(`${scope}:${key}`)) return
    tried.add(`${scope}:${key}`)
    try {
      const doc = await aiStore.read(scope, key)
      const text = doc.text.trim()
      if (!text || bytes + doc.size > MAX_CONTACT_BYTES) return
      bytes += doc.size
      blocks.push(`## ${scope === 'address' ? 'Person' : 'Domain'} ${key}\n${text}`)
    } catch { /* bad key or unreadable */ }
  }
  for (const a of people) {
    await take('address', a)
    await take('domain', a.split('@')[1])
  }
  return blocks.join('\n\n')
}

async function text(aiStore, scope) {
  try { return (await aiStore.read(scope)).text.trim() } catch { return '' }
}

// deps: { session, prefs(section), aiStore, mailStore, context, now }
// -> the values for fillSystemPrompt(), plus refs of the page.
export async function agentPromptValues({ session, prefs, aiStore, mailStore, context = {}, now = new Date() }) {
  const id = identity(prefs, session.user)
  let display = {}
  try { display = prefs('display') || {} } catch { /* defaults */ }
  const { date, timezone } = agentToday(display.timezone || 'UTC', now)
  const refs = await pageRefs(context, mailStore)
  const people = await peopleInView(context, mailStore, id.own)
  return {
    name: id.name,
    address: id.address,
    date,
    timezone,
    language: LANGUAGE[display.language] || 'English',
    instructions: await text(aiStore, 'instructions'),
    memory: await text(aiStore, 'user'),
    contact_memory: await contactMemory(aiStore, people),
    page_context: pageJson(context, refs)
  }
}
