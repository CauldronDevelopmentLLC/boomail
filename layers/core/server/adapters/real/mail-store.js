// The real MailStore (shared/adapters.js, MAIL_STORE) on boomail's IMAP client.
//
// Folder paths are plain Unicode with the server's delimiter, for example
// "INBOX.Lists.FSB". The delimiter comes from NAMESPACE. Special folders come
// from config.folders, not from SPECIAL-USE (plan #decisions): Dovecot marks
// root-level folders, but users' real folders live under INBOX.
//
// One IMAP connection does all the work, one operation at a time, so a SELECT
// and the command after it never interleave with another request. watch()
// opens its own connection for IDLE.

import { BoomailError } from '#shared/errors.js'
import { listOptions, searchOptions } from '#shared/adapters.js'
import { check } from '#shared/schema.js'
import { ImapClient, quoted, astr } from '../../protocols/imap.js'
import { parseHeaderDate, parseInternalDate, formatSearchDate } from '../../protocols/text.js'
import { imapOptions, folderConfig } from './config.js'

export const FLAG_TO_IMAP = Object.freeze({
  seen: '\\Seen', answered: '\\Answered', flagged: '\\Flagged', draft: '\\Draft', forwarded: '$Forwarded', mdnSent: '$MDNSent'
})
const IMAP_TO_FLAG = Object.fromEntries(Object.entries(FLAG_TO_IMAP).map(([k, v]) => [v.toLowerCase(), k]))

const ROLE_ORDER = ['inbox', 'drafts', 'sent', 'trash', 'spam', 'junk', 'archive']

const SORT_KEYS = { date: 'DATE', arrival: 'ARRIVAL', from: 'FROM', to: 'TO', cc: 'CC', subject: 'SUBJECT', size: 'SIZE' }

const IDLE_REFRESH = 29 * 60 * 1000
// Cached list orders per MailStore (folder, sort, dir, thread). 35,000 rows take about 1 MB.
const ORDER_CACHE = 8
// Cached quick filter orders, kept apart so typing does not push out the
// plain orders. Paging through one filter's matches reuses its entry.
const FILTER_CACHE = 4

// SEARCH criteria for the list's quick filter: the text in the Subject, From
// or To header (the list's subject and sender or recipient columns). IMAP
// SEARCH matches substrings, case-insensitive.
export function filterCriteria(q) {
  const text = String(q ?? '').trim()
  if (!text) return ['ALL']
  const t = quoted(text)
  return ['OR', 'OR', 'SUBJECT', t, 'FROM', t, 'TO', t]
}

const TEXT_KEYS = { from: 'FROM', to: 'TO', cc: 'CC', subject: 'SUBJECT', body: 'BODY' }

const badSearch = (message, field) => new BoomailError('BAD_REQUEST', message, { field })

function searchDate(ymd, field) {
  const d = formatSearchDate(ymd)
  if (!d) throw badSearch(`${field} must be a real day (YYYY-MM-DD).`, field)
  return d
}

// SEARCH criteria for MailStore.search (options checked by searchOptions in
// shared/adapters.js), all ANDed. Every value from the caller goes out as a
// quoted string or a literal (quoted()), and a header name as an astring, so
// no value can add criteria or end the command. Dates go out as IMAP dates
// ("2-Nov-2026"), checked to be real days. since and before match the Date
// header's day (SENTSINCE, SENTBEFORE), not the arrival time.
export function searchCriteria({ q = '', where = 'all', filter = '', since, before, unseen, flagged, header } = {}) {
  const out = []
  const text = String(q ?? '').trim()
  if (text) {
    const t = quoted(text)
    if (where === 'all') out.push('OR', 'OR', 'OR', 'OR', 'FROM', t, 'TO', t, 'CC', t, 'SUBJECT', t, 'BODY', t)
    else if (where === 'people') out.push('OR', 'OR', 'FROM', t, 'TO', t, 'CC', t)
    else if (TEXT_KEYS[where]) out.push(TEXT_KEYS[where], t)
    else throw badSearch(`Unknown search field ${where}.`, 'where')
  }
  // The quick filter: Subject, From or To.
  const f = String(filter ?? '').trim()
  if (f) out.push(...filterCriteria(f))
  if (since !== undefined) out.push('SENTSINCE', searchDate(since, 'since'))
  if (before !== undefined) out.push('SENTBEFORE', searchDate(before, 'before'))
  if (unseen !== undefined) out.push(unseen ? 'UNSEEN' : 'SEEN')
  if (flagged !== undefined) out.push(flagged ? 'FLAGGED' : 'UNFLAGGED')
  if (header) {
    if (!/^[!-9;-~]+$/.test(String(header.name))) throw badSearch('Bad header name.', 'header.name')
    out.push('HEADER', astr(header.name), quoted(String(header.value ?? '')))
  }
  // IMAP4rev1 literals cannot hold NUL; the server would refuse the command.
  if (out.some(p => typeof p === 'object' && String(p.v).includes('\0'))) throw badSearch('Search text cannot hold NUL.', 'q')
  return out.length ? out : ['ALL']
}

// Big uid lists go out in batches, so no command line gets near Dovecot's
// imap_max_line_length (64 kB) and no reply holds thousands of header blocks.
export const FETCH_BATCH = 500

export function uidBatches(uids, size = FETCH_BATCH) {
  const sorted = [...new Set(uids)].sort((a, b) => a - b)
  const out = []
  for (let i = 0; i < sorted.length; i += size) out.push(sorted.slice(i, i + size))
  return out
}

const MAX_UID = 2 ** 32 - 1

function checkUids(uids) {
  if (!Array.isArray(uids)) throw new BoomailError('BAD_REQUEST', 'uids must be a list.', { field: 'uids' })
  return [...new Set(uids.map(Number).filter(n => Number.isInteger(n) && n > 0 && n <= MAX_UID))]
}

export function flagNames(imapFlags) {
  return [...new Set((imapFlags || []).map(f => IMAP_TO_FLAG[String(f).toLowerCase()]).filter(Boolean))]
}

export function flagObject(imapFlags) {
  const names = new Set(flagNames(imapFlags))
  return Object.fromEntries(Object.keys(FLAG_TO_IMAP).map(k => [k, names.has(k)]))
}

const imapFlags = names => (names || []).map(n => FLAG_TO_IMAP[n]).filter(Boolean)

const bytes = b => new Uint8Array(b.buffer, b.byteOffset, b.byteLength)

function isoDate(envDate, internalDate) {
  const d = parseHeaderDate(envDate) || parseInternalDate(internalDate) || new Date(0)
  return d.toISOString()
}

// The page FETCH: one round trip for 50 rows. The Content-Type header gives
// the attachment marker without BODYSTRUCTURE.
export const ROW_ITEMS = Object.freeze(['UID', 'FLAGS', 'ENVELOPE', 'RFC822.SIZE', 'INTERNALDATE', 'BODY.PEEK[HEADER.FIELDS (CONTENT-TYPE)]'])
const CT_SECTION = 'HEADER.FIELDS (CONTENT-TYPE)'

// true when the top-level Content-Type is multipart/mixed (SquirrelMail's "+").
export function isMixed(headerBytes) {
  if (!headerBytes?.length) return false
  const text = Buffer.from(headerBytes).toString('latin1').replace(/\r?\n[ \t]+/g, ' ')
  const m = /^content-type:\s*([^;\s]+)/im.exec(text)
  return !!m && m[1].toLowerCase() === 'multipart/mixed'
}

export function summaryOf(f, depth = 0) {
  const e = f.envelope || { from: [], to: [], cc: [], subject: '' }
  return {
    uid: f.uid,
    from: e.from,
    to: e.to,
    cc: e.cc,
    subject: e.subject || '',
    date: isoDate(e.date, f.internalDate),
    size: f.size || 0,
    flags: flagObject(f.flags),
    attachment: isMixed(f.sections?.[CT_SECTION]),
    depth
  }
}

// Thread trees to [{ uid, depth }] with roots ordered by rank (sort position).
export function flattenThreads(trees, rank) {
  const best = n => Math.min(n.uid !== null && rank.has(n.uid) ? rank.get(n.uid) : Infinity, ...n.children.map(best))
  const out = []
  const walk = (n, depth) => {
    if (n.uid !== null) out.push({ uid: n.uid, depth })
    const next = n.uid !== null ? depth + 1 : depth
    for (const c of n.children) walk(c, next)
  }
  trees
    .map(t => ({ t, r: t.uid !== null && rank.has(t.uid) ? rank.get(t.uid) : best(t) }))
    .sort((a, b) => a.r - b.r)
    .forEach(({ t }) => walk(t, 0))
  return out
}

function compareSegments(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = a[i].localeCompare(b[i], undefined, { sensitivity: 'base' }) || a[i].localeCompare(b[i])
    if (c) return c
  }
  return a.length - b.length
}

export class RealMailStore {
  constructor({ user, password, config = {} }) {
    this.user = user
    this.password = password
    this.config = config
    this.folders = folderConfig(config)
    this.imap = null
    this.connecting = null
    this.chain = Promise.resolve()
    this.watchers = new Set()
    this.closed = false
    this.pending = 0
    // Log out after this long without a request; the next request logs in
    // again. Dovecot allows 10 connections per user and IP (every boomail
    // session comes from 127.0.0.1), so idle sessions must not hold one.
    this.idleClose = imapOptions(config).idleClose ?? 60000
    this.idleTimer = null
    this.orders = new Map() // list order cache, see order()
    this.filters = new Map() // quick filter order cache, see order()
  }

  client() {
    return new ImapClient({ ...imapOptions(this.config), user: this.user, password: this.password })
  }

  async connection() {
    if (this.closed) throw new BoomailError('MAIL_SERVER', 'The mail store is closed.')
    if (this.imap && this.imap.usable) return this.imap
    if (!this.connecting) {
      const c = this.client()
      this.connecting = c.connect().then(() => {
        this.imap = c
        return c
      }).finally(() => {
        this.connecting = null
      })
    }
    return this.connecting
  }

  // Logs in now. Core calls this at login to check the password.
  async connect() {
    await this.connection()
    return this
  }

  // Runs fn(imap) after every earlier operation is done.
  exclusive(fn) {
    this.pending++
    clearTimeout(this.idleTimer)
    const run = this.chain.then(async () => fn(await this.connection()))
    this.chain = run.catch(() => {}).then(() => {
      if (--this.pending === 0 && this.idleClose && !this.closed) {
        this.idleTimer = setTimeout(() => this.disconnectIdle(), this.idleClose)
        this.idleTimer.unref?.()
      }
    })
    return run
  }

  // Logs out the main connection when no request is waiting.
  async disconnectIdle() {
    if (this.pending || this.closed || !this.imap) return
    const imap = this.imap
    this.imap = null
    await imap.logout().catch(() => {})
  }

  role(path) {
    if (path.toUpperCase() === 'INBOX') return 'inbox'
    for (const [role, p] of Object.entries(this.folders)) if (p && p === path) return role
    return null
  }

  async delimiter(imap) {
    return (await imap.namespace()).delimiter
  }

  // -- folders -----------------------------------------------------------------

  listFolders({ sizes = false } = {}) {
    return this.exclusive(async imap => {
      const d = await this.delimiter(imap)
      const rows = await imap.list({ status: sizes ? ['MESSAGES', 'UNSEEN', 'SIZE'] : ['MESSAGES', 'UNSEEN'] })
      const folders = rows.map(r => {
        const path = r.path.toUpperCase() === 'INBOX' ? 'INBOX' : r.path
        const segs = path.split(d)
        const f = {
          path,
          name: segs[segs.length - 1] || path,
          parent: segs.length > 1 ? segs.slice(0, -1).join(d) : null,
          level: segs.length - 1,
          role: this.role(path),
          total: r.status?.messages || 0,
          unseen: r.status?.unseen || 0,
          subscribed: r.subscribed || path === 'INBOX',
          noSelect: r.flags.has('\\noselect') || r.flags.has('\\nonexistent')
        }
        if (sizes) f.size = r.status?.size || 0
        return { f, segs }
      })
      folders.sort((a, b) => {
        const ra = a.f.role ? ROLE_ORDER.indexOf(a.f.role) : Infinity
        const rb = b.f.role ? ROLE_ORDER.indexOf(b.f.role) : Infinity
        if (ra !== rb) return ra - rb
        return compareSegments(a.segs, b.segs)
      })
      return { delimiter: d, folders: folders.map(x => x.f) }
    })
  }

  status(folder) {
    return this.exclusive(async imap => {
      const st = await imap.status(folder, ['MESSAGES', 'UNSEEN', 'UIDVALIDITY', 'UIDNEXT'])
      return { total: st.messages || 0, unseen: st.unseen || 0, uidValidity: st.uidvalidity, uidNext: st.uidnext }
    })
  }

  async checkName(imap, path) {
    const d = await this.delimiter(imap)
    if (!path || path.split(d).some(s => !s.trim()) || /[\r\n\0*%]/.test(path)) {
      throw new BoomailError('BAD_REQUEST', 'The folder name is not valid.', { field: 'name' })
    }
  }

  createFolder(path) {
    return this.exclusive(async imap => {
      await this.checkName(imap, path)
      const found = await imap.list({ pattern: path, status: [] })
      if (found.some(r => r.path === path && !r.flags.has('\\nonexistent'))) throw new BoomailError('FOLDER_EXISTS', `${path} already exists.`)
      await imap.create(path)
      await imap.subscribe(path)
    })
  }

  // Folders at path and below, deepest first.
  async subtree(imap, path) {
    const d = await this.delimiter(imap)
    const self = await imap.list({ pattern: path, status: [] })
    const kids = await imap.list({ pattern: `${path}${d}*`, status: [] })
    return [...self.filter(r => r.path === path), ...kids].sort((a, b) => b.path.split(d).length - a.path.split(d).length)
  }

  renameFolder(path, newPath) {
    return this.exclusive(async imap => {
      await this.checkName(imap, newPath)
      const tree = await this.subtree(imap, path)
      if (!tree.some(r => r.path === path)) throw new BoomailError('NOT_FOUND', `${path} does not exist.`)
      const there = await imap.list({ pattern: newPath, status: [] })
      if (there.some(r => r.path === newPath)) throw new BoomailError('FOLDER_EXISTS', `${newPath} already exists.`)
      if (imap.selected?.path === path || imap.selected?.path.startsWith(path)) await imap.unselect()
      await imap.rename(path, newPath)
      // Move the subscriptions with the folders.
      for (const r of tree.filter(x => x.subscribed)) {
        const moved = newPath + r.path.slice(path.length)
        await imap.unsubscribe(r.path).catch(() => {})
        await imap.subscribe(moved).catch(() => {})
      }
    })
  }

  deleteFolder(path) {
    return this.exclusive(async imap => {
      const tree = await this.subtree(imap, path)
      if (!tree.some(r => r.path === path)) throw new BoomailError('NOT_FOUND', `${path} does not exist.`)
      if (imap.selected && tree.some(r => r.path === imap.selected.path)) await imap.unselect()
      for (const r of tree) {
        if (!r.flags.has('\\nonexistent')) {
          await imap.delete(r.path).catch(e => {
            if (e.code !== 'NOT_FOUND') throw e
          })
        }
        await imap.unsubscribe(r.path).catch(() => {})
      }
    })
  }

  subscribeFolder(path, subscribed) {
    return this.exclusive(async imap => {
      const found = await imap.list({ pattern: path, status: [] })
      if (!found.some(r => r.path === path)) throw new BoomailError('NOT_FOUND', `${path} does not exist.`)
      if (subscribed) await imap.subscribe(path)
      else await imap.unsubscribe(path)
    })
  }

  // -- messages ----------------------------------------------------------------

  async listMessages(folder, options = {}) {
    const r = check(listOptions, options)
    if (r.errors.length) throw new BoomailError('BAD_REQUEST', r.errors[0].message || 'Bad list options.', { field: r.errors[0].path })
    const { sort, dir, page, size, thread } = r.value
    const q = r.value.q.trim()
    return this.exclusive(async imap => {
      const info = await this.freshSelect(imap, folder)
      const rows = await this.order(imap, info, { sort, dir, thread, q })
      const slice = rows.slice((page - 1) * size, page * size)
      const fetched = new Map()
      for (const f of await imap.fetch(slice.map(x => x.uid), ROW_ITEMS)) fetched.set(f.uid, f)
      const messages = slice.filter(x => fetched.has(x.uid)).map(x => summaryOf(fetched.get(x.uid), x.depth))
      return { uidValidity: info.uidValidity, total: rows.length, messages }
    })
  }

  // SELECT the folder, or, when it is already open, NOOP so the server reports
  // changes. A folder that changed while open is selected again, so its state
  // (uidValidity, uidNext, exists) names its contents for the order cache.
  async freshSelect(imap, folder) {
    if (imap.selected?.path === folder && !imap.selected.readOnly) {
      await imap.run(['NOOP'])
      if (!imap.selected.dirty) return imap.selected
      return imap.select(folder, { force: true })
    }
    return imap.select(folder)
  }

  // The list order (SORT, and THREAD in thread mode) for the whole folder:
  // [{ uid, depth }]. A big folder costs the server a full SORT and THREAD on
  // every page, so the order is cached per folder state and options. Only
  // the order is cached; each page still FETCHes fresh flags and envelopes.
  // q (the quick filter) goes to the server as SORT and THREAD criteria, so
  // only the matching uids come back.
  async order(imap, info, { sort, dir, thread, q = '' }) {
    const state = `${info.uidValidity}|${info.uidNext}|${info.exists}`
    const id = `${info.path}|${sort}|${dir}|${thread}|${q}`
    const cache = q ? this.filters : this.orders
    const hit = cache.get(id)
    if (hit && hit.state === state && !info.dirty) return hit.rows
    const criteria = filterCriteria(q)
    let rows
    if (thread) {
      // Thread roots follow the plain sort, which may be cached already.
      const sorted = await this.order(imap, info, { sort, dir, thread: false, q })
      const rank = new Map(sorted.map((r, i) => [r.uid, i]))
      rows = flattenThreads(await imap.thread(criteria), rank)
    } else {
      let key = SORT_KEYS[sort]
      if ((sort === 'from' || sort === 'to') && imap.caps.has('SORT=DISPLAY')) key = `DISPLAY${key}`
      rows = (await imap.sort(dir === 'desc' ? ['REVERSE', key] : [key], criteria)).map(uid => ({ uid, depth: 0 }))
    }
    cache.delete(id)
    cache.set(id, { state, rows })
    const max = q ? FILTER_CACHE : ORDER_CACHE
    while (cache.size > max) cache.delete(cache.keys().next().value)
    return rows
  }

  // Drops cached list orders for a folder this store just changed.
  forget(folder) {
    for (const cache of [this.orders, this.filters]) {
      for (const id of [...cache.keys()]) if (id.startsWith(`${folder}|`)) cache.delete(id)
    }
  }

  async fetchOne(imap, folder, uid, items) {
    await imap.select(folder)
    const [f] = await imap.fetch([uid], items)
    if (!f) throw new BoomailError('NOT_FOUND', `Message ${uid} is not in ${folder}.`)
    return f
  }

  fetchMessage(folder, uid) {
    return this.exclusive(async imap => {
      const f = await this.fetchOne(imap, folder, uid, ['UID', 'FLAGS', 'RFC822.SIZE', 'INTERNALDATE', 'BODY.PEEK[]'])
      return {
        uid: f.uid,
        uidValidity: imap.selected.uidValidity,
        flags: flagNames(f.flags),
        size: f.size || 0,
        internalDate: (parseInternalDate(f.internalDate) || new Date(0)).toISOString(),
        raw: bytes(f.sections[''] || Buffer.alloc(0))
      }
    })
  }

  fetchPart(folder, uid, part) {
    if (!/^\d+(\.\d+)*$/.test(String(part))) return Promise.reject(new BoomailError('BAD_REQUEST', 'Bad part number.', { field: 'part' }))
    return this.exclusive(async imap => {
      const f = await this.fetchOne(imap, folder, uid, ['UID', `BODY.PEEK[${part}.MIME]`, `BODY.PEEK[${part}]`])
      const headers = f.sections[`${part}.MIME`]
      const body = f.sections[String(part)]
      if (!headers?.length && !body?.length) throw new BoomailError('NOT_FOUND', `Part ${part} is not in message ${uid}.`)
      return { headers: bytes(headers || Buffer.alloc(0)), body: bytes(body || Buffer.alloc(0)) }
    })
  }

  fetchSource(folder, uid) {
    return this.exclusive(async imap => {
      const f = await this.fetchOne(imap, folder, uid, ['UID', 'BODY.PEEK[]'])
      return bytes(f.sections[''] || Buffer.alloc(0))
    })
  }

  // Raw messages for uids, in the order given. Missing uids are left out.
  fetchSources(folder, uids) {
    let list
    try {
      list = checkUids(uids)
    } catch (e) {
      return Promise.reject(e)
    }
    return this.exclusive(async imap => {
      const info = await imap.select(folder)
      const found = new Map()
      for (const batch of uidBatches(list)) {
        for (const f of await imap.fetch(batch, ['UID', 'INTERNALDATE', 'BODY.PEEK[]'])) {
          // Skip unsolicited FETCH replies (flag changes) that carry no body.
          if (!f.sections['']) continue
          found.set(f.uid, {
            uid: f.uid,
            internalDate: (parseInternalDate(f.internalDate) || new Date(0)).toISOString(),
            raw: bytes(f.sections[''])
          })
        }
      }
      return { uidValidity: info.uidValidity, messages: list.filter(u => found.has(u)).map(u => found.get(u)) }
    })
  }

  setFlags(folder, uids, { add = [], remove = [] } = {}) {
    return this.exclusive(async imap => {
      await imap.select(folder)
      if (!uids.length) return null
      if (add.length) await imap.store(uids, '+', imapFlags(add))
      if (remove.length) await imap.store(uids, '-', imapFlags(remove))
      return null
    })
  }

  transfer(folder, uids, target, move) {
    return this.exclusive(async imap => {
      await imap.select(folder)
      if (!uids.length) return { uids: [] }
      this.forget(target)
      if (move) this.forget(folder)
      const r = await imap.copy(uids, target, { move })
      return { uids: uids.map(u => r.map.get(u)).filter(u => u !== undefined) }
    })
  }

  moveMessages(folder, uids, target) {
    return this.transfer(folder, uids, target, true)
  }

  copyMessages(folder, uids, target) {
    return this.transfer(folder, uids, target, false)
  }

  deleteMessages(folder, uids) {
    const trash = this.folders.trash
    if (!trash || folder === trash) return this.expungeMessages(folder, uids)
    return this.transfer(folder, uids, trash, true).then(() => null)
  }

  // Deletes for good: \Deleted, then UID EXPUNGE of exactly these uids.
  expungeMessages(folder, uids) {
    return this.exclusive(async imap => {
      await imap.select(folder)
      if (!uids.length) return null
      this.forget(folder)
      await imap.store(uids, '+', ['\\Deleted'])
      await imap.expunge(uids)
      return null
    })
  }

  appendMessage(folder, raw, { flags = [], date } = {}) {
    return this.exclusive(async imap => {
      this.forget(folder)
      const r = await imap.append(folder, raw, { flags: imapFlags(flags), date })
      if (r.uid === null) throw new BoomailError('MAIL_SERVER', 'The server did not report the new message uid.')
      return { uid: r.uid, uidValidity: r.uidValidity }
    })
  }

  search(folder, options = {}) {
    let criteria, countOnly
    try {
      const r = check(searchOptions, options ?? {})
      if (r.errors.length) throw badSearch(r.errors[0].message || 'Bad search options.', r.errors[0].path)
      criteria = searchCriteria(r.value)
      countOnly = r.value.countOnly
    } catch (e) {
      return Promise.reject(e)
    }
    return this.exclusive(async imap => {
      const info = await imap.select(folder)
      // countOnly: ESEARCH RETURN (COUNT), or a plain SEARCH without ESEARCH.
      if (countOnly) return { uidValidity: info.uidValidity, uids: [], count: await imap.count(criteria) }
      // SORT takes the same criteria as SEARCH and returns newest first.
      const uids = await imap.sort(['REVERSE', 'DATE'], criteria)
      return { uidValidity: info.uidValidity, uids }
    })
  }

  // The raw header block of each uid (BODY.PEEK[HEADER]: never sets \Seen),
  // decoded as UTF-8 with bad bytes replaced. Same order as uids; missing
  // uids are left out.
  fetchHeaders(folder, uids) {
    let list
    try {
      list = checkUids(uids)
    } catch (e) {
      return Promise.reject(e)
    }
    return this.exclusive(async imap => {
      const info = await imap.select(folder)
      const found = new Map()
      for (const batch of uidBatches(list)) {
        for (const f of await imap.fetch(batch, ['UID', 'BODY.PEEK[HEADER]'])) {
          // Skip unsolicited FETCH replies (flag changes) that carry no header.
          if (f.sections.HEADER) found.set(f.uid, f.sections.HEADER.toString('utf8'))
        }
      }
      return { uidValidity: info.uidValidity, headers: list.filter(u => found.has(u)).map(u => ({ uid: u, raw: found.get(u) })) }
    })
  }

  // List rows for uids, in the order given. Missing uids are left out.
  summaries(folder, uids) {
    return this.exclusive(async imap => {
      const info = await imap.select(folder)
      const fetched = new Map()
      if (uids.length) {
        for (const f of await imap.fetch(uids, ROW_ITEMS)) fetched.set(f.uid, f)
      }
      return { uidValidity: info.uidValidity, messages: uids.filter(u => fetched.has(u)).map(u => summaryOf(fetched.get(u))) }
    })
  }

  async watch(folder, listener) {
    const w = new Watcher(this, folder, listener)
    await w.start()
    this.watchers.add(w)
    return {
      stop: async () => {
        this.watchers.delete(w)
        await w.stop()
      }
    }
  }

  async close() {
    if (this.closed) return null
    this.closed = true
    clearTimeout(this.idleTimer)
    await Promise.all([...this.watchers].map(w => w.stop().catch(() => {})))
    this.watchers.clear()
    const imap = this.imap || (this.connecting && (await this.connecting.catch(() => null)))
    await this.chain
    await imap?.logout().catch(() => {})
    return null
  }
}

// IDLE on its own connection. Reports { type: 'new' | 'expunged' | 'flags',
// folder, uids }. Re-issues IDLE every 29 minutes and reconnects after a drop.
export class Watcher {
  constructor(store, folder, listener, { refresh = IDLE_REFRESH, retry = 1000, maxRetry = 60000 } = {}) {
    Object.assign(this, { store, folder, listener, refresh, retry, maxRetry })
    this.known = null
    this.stopped = false
    this.tries = 0
  }

  emit(type, uids) {
    if (!uids.length || this.stopped) return
    try {
      this.listener({ type, folder: this.folder, uids })
    } catch (e) {
      this.store.config.log?.('watch listener failed', e)
    }
  }

  async start() {
    await this.open()
  }

  async open() {
    const imap = this.store.client()
    this.imap = imap
    await imap.connect()
    await imap.select(this.folder, { readOnly: true })
    const uids = await imap.search(['ALL'])
    if (this.known) {
      const was = new Set(this.known)
      const now = new Set(uids)
      this.emit('expunged', this.known.filter(u => !now.has(u)))
      this.emit('new', uids.filter(u => !was.has(u)))
    }
    this.known = uids
    this.tries = 0
    imap.on('exists', () => {
      this.pendingNew = true
      this.handle?.done()
    })
    imap.on('expunge', seq => {
      const [uid] = this.known.splice(seq - 1, 1)
      if (uid !== undefined) this.emit('expunged', [uid])
    })
    imap.on('fetch', f => {
      const uid = f.uid || this.known[f.seq - 1]
      if (uid !== undefined && f.flags) this.emit('flags', [uid])
    })
    imap.on('close', () => {
      if (!this.stopped && this.imap === imap) this.reconnectLater()
    })
    this.loop = this.cycle(imap).catch(e => {
      if (!this.stopped) this.store.config.log?.('watch: IDLE loop ended', e)
    })
  }

  async cycle(imap) {
    while (!this.stopped && imap.usable) {
      if (this.pendingNew) {
        this.pendingNew = false
        const max = this.known.length ? Math.max(...this.known) : 0
        const fresh = (await imap.search(['UID', `${max + 1}:*`])).filter(u => u > max)
        this.known.push(...fresh)
        this.emit('new', fresh)
        continue
      }
      this.handle = await imap.idle()
      const timer = setTimeout(() => this.handle?.done(), this.refresh)
      if (this.pendingNew || this.stopped) this.handle.done()
      try {
        await this.handle.finished
      } finally {
        clearTimeout(timer)
        this.handle = null
      }
    }
  }

  reconnectLater() {
    const delay = Math.min(this.maxRetry, this.retry * 2 ** this.tries++)
    this.timer = setTimeout(() => {
      if (this.stopped) return
      this.open().catch(e => {
        this.store.config.log?.('watch: reconnect failed', e)
        if (!this.stopped) this.reconnectLater()
      })
    }, delay)
  }

  async stop() {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.timer)
    const imap = this.imap
    if (!imap) return
    try {
      if (this.handle) await Promise.race([this.handle.done(), new Promise(r => setTimeout(r, 5000))])
      await this.loop
    } catch {
      // closing anyway
    }
    await imap.logout().catch(() => {})
  }
}

// Resolves to a logged-in MailStore. Rejects with AUTH_FAILED on a wrong
// password and SERVER_CAPABILITY when the server is not Dovecot 2.4.
export async function createMailStore(opts) {
  return new RealMailStore(opts).connect()
}
