// Short tool step lines for the pane: "Searched INBOX: 42 matches". From
// the arguments while a tool runs, and from the result when it is done.
// Never more than 500 characters; subjects are cut.


const cut = (t, n = 60) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim()
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}
const q = t => `"${cut(t)}"`
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const where = folder => (folder === '*' ? 'all folders' : folder || 'INBOX')

const who = a => a?.address || a?.domain || ''

const RUNNING = {
  list_folders: () => 'Listing folders',
  list_messages: a => `Listing ${where(a.folder)}`,
  search: a => (a.text ? `Searching ${where(a.folder)} for ${cut(a.text, 40)}` : `Searching ${where(a.folder)}`),
  read_message: () => 'Reading a message',
  read_headers: () => 'Reading headers',
  read_thread: () => 'Reading a thread',
  get_identities: () => 'Looking up your addresses',
  correspondence: a => `Looking up ${cut(who(a), 80) || 'a correspondent'}`,
  memory_read: a => (a.key ? `Reading notes on ${cut(a.key, 80)}` : 'Reading memory'),
  memory_write: () => 'Updating memory',
  propose_draft: () => 'Writing a draft',
  propose_moves: a => `Suggesting ${plural(a.moves?.length || 0, 'move')}`,
  summarize_job: a => `Estimating a summary of ${where(a.filter?.folder)}`,
  attachment_text: () => 'Reading an attachment',
  followups: a => (a.direction === 'awaiting_reply' ? 'Finding mail waiting for a reply' : 'Finding unanswered mail')
}

// Long text comes in parts (offset, nextOffset).
const partOf = t => (t?.offset > 0 ? 'Read more of ' : 'Read ')
const moreOf = t => (t?.nextOffset ? ' (more to read)' : '')

const DONE = {
  list_folders: (a, r) => `Listed ${plural(r.folders.length, 'folder')}`,
  list_messages: (a, r) => `Listed ${where(a.folder)}: ${plural(r.total, 'message')}`,
  search: (a, r) => {
    const total = r.counts?.length ? r.counts.reduce((n, c) => n + c.count, 0) : r.total
    return a.countOnly ? `Counted ${where(a.folder)}: ${plural(total, 'message')}` : `Searched ${where(a.folder)}: ${plural(total, 'match', 'matches')}`
  },
  read_message: (a, r) => `${partOf(r.body)}${q(r.headers?.subject || '(no subject)')}${moreOf(r.body)}`,
  read_headers: (a, r) => (r.digest?.auth ? `Read headers: DMARC ${r.digest.auth.dmarc}` : 'Read headers'),
  read_thread: (a, r) => `Read a thread: ${plural(r.messages?.length ?? r.total ?? 0, 'message')}`,
  get_identities: (a, r) => `Found ${plural(r.addresses?.length || 0, 'address', 'addresses')}`,
  correspondence: (a, r) => `Looked up ${cut(r.who || who(a), 80)}`,
  memory_read: (a, r) => (r.text ? `Read memory${a.key ? ` on ${cut(a.key, 80)}` : ''}` : 'Memory is empty'),
  memory_write: a => `Memory updated: ${cut(a.section, 80)}`,
  propose_draft: () => 'Suggested a draft',
  propose_moves: (a, r) => `Suggested ${plural(r.count ?? a.moves?.length ?? 0, 'move')}`,
  summarize_job: (a, r) => `Estimated ${plural(r.messages, 'message')}`,
  attachment_text: (a, r) => `${partOf(r)}${q(r.name || 'an attachment')}${moreOf(r)}`,
  followups: (a, r) => `Found ${plural(r.rows?.length || 0, 'conversation')}`
}

const safe = (fn, fallback) => {
  try { return cut(fn(), 500) || fallback } catch { return fallback }
}

export function agentRunningSummary(name, args) {
  return safe(() => (RUNNING[name] ? RUNNING[name](args || {}) : `Running ${name}`), `Running ${name}`)
}

export function agentDoneSummary(name, args, result) {
  return safe(() => (DONE[name] ? DONE[name](args || {}, result || {}) : `Ran ${name}`), `Ran ${name}`)
}

// A one-line stub for a compacted tool result, naming what to call again:
// "[read_message INBOX/17/1 offset 60000 removed; call it again to re-read]".
export function agentToolStub(name, args) {
  const what = [args?.ref || args?.folder, args?.part ? `part ${args.part}` : '', args?.offset ? `offset ${args.offset}` : '']
    .filter(Boolean).map(x => cut(x, 200)).join(' ')
  return `[${name}${what ? ` ${what}` : ''} removed; call it again to re-read]`
}

