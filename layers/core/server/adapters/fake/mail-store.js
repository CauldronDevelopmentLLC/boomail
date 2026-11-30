// In-memory MailStore (shared/adapters.js, MAIL_STORE). Behaves like the
// real IMAP adapter on Dovecot: SORT, THREAD=REFERENCES, SEARCH, flags,
// MOVE, COPY, APPEND, folder ops and IDLE-style change events.

import * as s from '#shared/schema.js'
import { BoomailError } from '#shared/errors.js'
import { FLAG_NAMES, SEARCH_WHERE, listOptions, searchOptions } from '#shared/adapters.js'
import { worldFor, newFolder, newMessage, copyMessage, assignRoles, notify } from './world.js'
import { baseSubject, bodyText, decodeWords, findPart, fromBin, header } from './mime.js'

const ROLE_ORDER = ['inbox', 'drafts', 'sent', 'trash', 'spam', 'junk', 'archive']

const notFound = what => new BoomailError('NOT_FOUND', `${what} not found.`)
const bad = msg => new BoomailError('BAD_REQUEST', msg)

export async function createMailStore({ user, password, config = {} } = {}) {
  const world = worldFor(config)
  const u = world.login(user, password)
  return mailStoreFor(world, u)
}

function flagsObject(set) {
  return Object.fromEntries(FLAG_NAMES.map(f => [f, set.has(f)]))
}

const dateOf = m => m.info.date || m.internalDate

const addrKey = list => {
  const a = list[0]
  return a ? (a.name || a.address).toLowerCase() : ''
}

const SORT_KEYS = {
  date: m => dateOf(m).getTime(),
  arrival: m => m.internalDate.getTime(),
  from: m => addrKey(m.info.from),
  to: m => addrKey(m.info.to),
  cc: m => addrKey(m.info.cc),
  subject: m => baseSubject(m.info.subject),
  size: m => m.raw.length
}

// IMAP SORT: ties go by uid, and desc (REVERSE) flips the whole order.
function sorter(sort, dir) {
  const key = SORT_KEYS[sort] || SORT_KEYS.date
  const sign = dir === 'asc' ? 1 : -1
  return (a, b) => {
    const x = key(a)
    const y = key(b)
    const c = x < y ? -1 : x > y ? 1 : a.uid - b.uid
    return c * sign
  }
}

// THREAD=REFERENCES, simplified: a message's parent is the nearest message
// in the folder named by its References (or In-Reply-To). Roots follow
// sort/dir; replies follow date order under their parent.
function threadOrder(msgs, sort, dir) {
  const byId = new Map()
  for (const m of msgs) if (m.info.messageId && !byId.has(m.info.messageId)) byId.set(m.info.messageId, m)
  const parent = new Map()
  for (const m of msgs) {
    const refs = m.info.references.length ? m.info.references : m.info.inReplyTo
    for (let i = refs.length - 1; i >= 0; i--) {
      const p = byId.get(refs[i])
      if (p && p !== m) { parent.set(m, p); break }
    }
  }
  // Break cycles: walk up from each message; a loop makes it a root.
  for (const m of msgs) {
    const seen = new Set([m])
    let p = parent.get(m)
    while (p) {
      if (seen.has(p)) { parent.delete(m); break }
      seen.add(p)
      p = parent.get(p)
    }
  }
  const kids = new Map()
  const roots = []
  for (const m of msgs) {
    const p = parent.get(m)
    if (p) {
      if (!kids.has(p)) kids.set(p, [])
      kids.get(p).push(m)
    } else roots.push(m)
  }
  roots.sort(sorter(sort, dir))
  const byDate = sorter('date', 'asc')
  const out = []
  const walk = (m, depth) => {
    out.push({ m, depth })
    for (const k of (kids.get(m) || []).sort(byDate)) walk(k, depth + 1)
  }
  for (const r of roots) walk(r, 0)
  return out
}

function summary(m, depth = 0) {
  return {
    uid: m.uid,
    from: m.info.from,
    to: m.info.to,
    cc: m.info.cc,
    subject: m.info.subject,
    date: dateOf(m).toISOString(),
    size: m.raw.length,
    flags: flagsObject(m.flags),
    // SquirrelMail's "+": only multipart/mixed, not alternative or related.
    attachment: String(m.info.root.type || '').toLowerCase() === 'multipart/mixed',
    depth
  }
}

// The phase 4 search criteria, checked with the shared searchOptions.
const AI_KEYS = ['since', 'before', 'unseen', 'flagged', 'header', 'countOnly']
const aiCriteria = s.object(Object.fromEntries(AI_KEYS.map(k => [k, searchOptions.shape[k]])))
const pickDefined = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined && o[k] !== null).map(k => [k, o[k]]))
const utf8 = new TextDecoder()

// SENTSINCE and SENTBEFORE compare the day of the Date header in the
// sender's own time zone. Without a Date header, the arrival day.
function sentDay(m) {
  if (m._day) return m._day
  let t = dateOf(m).getTime()
  if (m.info.date) {
    const z = /([+-])(\d{2})(\d{2})\s*(\([^)]*\))?\s*$/.exec(header(m.info.root.headers, 'date') || '')
    if (z) t += (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3])) * 60000
  }
  return (m._day = new Date(t).toISOString().slice(0, 10))
}

function checkFlags(list = []) {
  for (const f of list) if (!FLAG_NAMES.includes(f)) throw bad(`Unknown flag ${f}.`)
  return list
}

function checkUids(uids) {
  if (!Array.isArray(uids)) throw bad('uids must be a list.')
  return uids.map(Number).filter(n => Number.isInteger(n) && n > 0)
}

export function mailStoreFor(world, u) {
  const d = u.delimiter
  const watchers = new Set()
  let closed = false

  const open = () => {
    if (closed) throw new BoomailError('MAIL_SERVER', 'The connection is closed.')
  }
  const folderOf = path => {
    open()
    const f = u.folders.get(path)
    if (!f || f.noSelect) throw notFound(`Folder ${path}`)
    return f
  }
  const msgOf = (f, uid) => {
    const m = f.messages.get(Number(uid))
    if (!m) throw notFound(`Message ${uid}`)
    return m
  }
  const parentOf = path => {
    const i = path.lastIndexOf(d)
    return i < 0 ? null : path.slice(0, i)
  }
  const checkPath = path => {
    if (typeof path !== 'string' || !path) throw bad('Folder path is required.')
    if (/[\r\n\0*%]/.test(path)) throw bad('Folder name has a character that is not allowed.')
    if (path.split(d).some(x => !x)) throw bad('Folder name is empty.')
  }
  const ensureParents = path => {
    const segs = path.split(d)
    for (let i = 1; i < segs.length; i++) {
      const p = segs.slice(0, i).join(d)
      if (!u.folders.has(p)) u.folders.set(p, newFolder(p))
    }
  }
  const sizeOf = f => [...f.messages.values()].reduce((n, m) => n + m.raw.length, 0)
  const unseenOf = f => [...f.messages.values()].filter(m => !m.flags.has('seen')).length
  const trashFolder = () => [...u.folders.values()].find(f => f.role === 'trash' && !f.noSelect) || null

  const expunge = (f, uids) => {
    const gone = []
    for (const uid of uids) if (f.messages.delete(uid)) gone.push(uid)
    notify(u, 'expunged', f.path, gone)
  }
  const transfer = (folder, uids, target, move) => {
    const src = folderOf(folder)
    const dst = folderOf(target)
    const out = []
    const moved = []
    for (const uid of checkUids(uids)) {
      const m = src.messages.get(uid)
      if (!m) continue
      out.push(copyMessage(m, dst).uid)
      moved.push(uid)
    }
    if (move) expunge(src, moved)
    notify(u, 'new', dst.path, out)
    return { uids: out }
  }

  const store = {
    async listFolders({ sizes = false } = {}) {
      open()
      const all = [...u.folders.values()]
      const special = ROLE_ORDER.flatMap(r => all.filter(f => f.role === r))
      const segKey = p => p.split(d).map(x => x.toLowerCase())
      const rest = all.filter(f => !special.includes(f)).sort((a, b) => {
        const x = segKey(a.path)
        const y = segKey(b.path)
        for (let i = 0; i < Math.min(x.length, y.length); i++) {
          if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
        }
        return x.length - y.length
      })
      return {
        delimiter: d,
        folders: [...special, ...rest].map(f => {
          const row = {
            path: f.path,
            name: f.path.split(d).pop(),
            parent: parentOf(f.path),
            level: f.path.split(d).length - 1,
            role: f.role,
            total: f.messages.size,
            unseen: unseenOf(f),
            subscribed: f.subscribed,
            noSelect: f.noSelect
          }
          if (sizes) row.size = sizeOf(f)
          return row
        })
      }
    },

    async status(folder) {
      const f = folderOf(folder)
      return { total: f.messages.size, unseen: unseenOf(f), uidValidity: f.uidValidity, uidNext: f.uidNext }
    },

    async createFolder(path) {
      open()
      checkPath(path)
      if (u.folders.has(path)) throw new BoomailError('FOLDER_EXISTS', `Folder ${path} already exists.`)
      ensureParents(path)
      u.folders.set(path, newFolder(path))
      assignRoles(u)
    },

    async renameFolder(path, newPath) {
      open()
      checkPath(newPath)
      const f = u.folders.get(path)
      if (!f) throw notFound(`Folder ${path}`)
      if (path.toUpperCase() === 'INBOX') throw bad('INBOX cannot be renamed.')
      if (u.folders.has(newPath)) throw new BoomailError('FOLDER_EXISTS', `Folder ${newPath} already exists.`)
      if (newPath.startsWith(path + d)) throw bad('A folder cannot move into itself.')
      ensureParents(newPath)
      const moving = [...u.folders.values()].filter(x => x.path === path || x.path.startsWith(path + d))
      for (const x of moving) u.folders.delete(x.path)
      for (const x of moving) {
        const old = x.path
        x.path = newPath + old.slice(path.length)
        u.folders.set(x.path, x)
        if (u.roles[old]) { u.roles[x.path] = u.roles[old]; delete u.roles[old] }
      }
      assignRoles(u)
    },

    // Deletes the folder, its children and their mail.
    async deleteFolder(path) {
      open()
      if (!u.folders.has(path)) throw notFound(`Folder ${path}`)
      if (path.toUpperCase() === 'INBOX') throw bad('INBOX cannot be deleted.')
      for (const p of [...u.folders.keys()]) {
        if (p === path || p.startsWith(path + d)) { u.folders.delete(p); delete u.roles[p] }
      }
      assignRoles(u)
    },

    async subscribeFolder(path, subscribed) {
      open()
      const f = u.folders.get(path)
      if (!f) throw notFound(`Folder ${path}`)
      f.subscribed = !!subscribed
    },

    async listMessages(folder, opts = {}) {
      const f = folderOf(folder)
      const pick = { sort: opts.sort, dir: opts.dir, page: opts.page, size: opts.size, thread: opts.thread, q: opts.q }
      const r = s.check(listOptions, pick)
      if (!r.ok) throw new BoomailError('BAD_REQUEST', r.errors[0].message, { field: r.errors[0].path })
      const { sort, dir, page, size, thread } = r.value
      // The quick filter: OR SUBJECT FROM TO, as the real adapter sends it.
      const needle = r.value.q.trim().toLowerCase()
      const addrs = list => list.map(a => `${a.name} <${a.address}>`).join(', ')
      const hit = m => [m.info.subject, addrs(m.info.from), addrs(m.info.to)].some(t => t.toLowerCase().includes(needle))
      const msgs = [...f.messages.values()].filter(m => !needle || hit(m))
      const rows = thread
        ? threadOrder(msgs, sort, dir)
        : msgs.sort(sorter(sort, dir)).map(m => ({ m, depth: 0 }))
      const start = (page - 1) * size
      return {
        uidValidity: f.uidValidity,
        total: msgs.length,
        messages: rows.slice(start, start + size).map(r => summary(r.m, r.depth))
      }
    },

    async fetchMessage(folder, uid) {
      const f = folderOf(folder)
      const m = msgOf(f, uid)
      return {
        uid: m.uid,
        uidValidity: f.uidValidity,
        flags: FLAG_NAMES.filter(x => m.flags.has(x)),
        size: m.raw.length,
        internalDate: m.internalDate.toISOString(),
        raw: m.raw.slice()
      }
    },

    async fetchPart(folder, uid, part) {
      const m = msgOf(folderOf(folder), uid)
      const node = findPart(m.info.root, String(part))
      if (!node) throw notFound(`Part ${part}`)
      const bin = m.info.bin
      return { headers: fromBin(bin.slice(node.start, node.headerEnd)), body: fromBin(bin.slice(node.bodyStart, node.end)) }
    },

    async fetchSource(folder, uid) {
      return msgOf(folderOf(folder), uid).raw.slice()
    },

    async fetchSources(folder, uids) {
      const f = folderOf(folder)
      const messages = [...new Set(checkUids(uids))].map(uid => f.messages.get(uid)).filter(Boolean)
        .map(m => ({ uid: m.uid, internalDate: m.internalDate.toISOString(), raw: m.raw.slice() }))
      return { uidValidity: f.uidValidity, messages }
    },

    async setFlags(folder, uids, { add = [], remove = [] } = {}) {
      const f = folderOf(folder)
      checkFlags(add)
      checkFlags(remove)
      const changed = []
      for (const uid of checkUids(uids)) {
        const m = f.messages.get(uid)
        if (!m) continue
        for (const x of add) m.flags.add(x)
        for (const x of remove) m.flags.delete(x)
        changed.push(uid)
      }
      notify(u, 'flags', f.path, changed)
    },

    async moveMessages(folder, uids, target) {
      return transfer(folder, uids, target, true)
    },

    async copyMessages(folder, uids, target) {
      return transfer(folder, uids, target, false)
    },

    async deleteMessages(folder, uids) {
      const f = folderOf(folder)
      const trash = trashFolder()
      const list = checkUids(uids)
      if (!trash || trash === f) return expunge(f, list.filter(x => f.messages.has(x)))
      transfer(folder, list, trash.path, true)
    },

    // Delete for good in any folder. Missing uids are skipped, like UID EXPUNGE.
    async expungeMessages(folder, uids) {
      const f = folderOf(folder)
      expunge(f, checkUids(uids).filter(x => f.messages.has(x)))
    },

    async appendMessage(folder, raw, { flags = [], date } = {}) {
      const f = folderOf(folder)
      if (!(raw instanceof Uint8Array)) throw bad('raw must be a Uint8Array.')
      if (raw.length > world.maxMessageSize) throw new BoomailError('TOO_LARGE', 'The message is too large.')
      const m = newMessage(f, raw, { flags: checkFlags(flags), date })
      notify(u, 'new', f.path, [m.uid])
      return { uid: m.uid, uidValidity: f.uidValidity }
    },

    // The phase 4 criteria (since, before, unseen, flagged, header,
    // countOnly) are ANDed with the text search, as the real adapter sends them.
    async search(folder, { q = '', where = 'all', filter = '', ...more } = {}) {
      const f = folderOf(folder)
      if (!SEARCH_WHERE.includes(where)) throw bad(`Unknown search field ${where}.`)
      const ai = s.check(aiCriteria, pickDefined(more, AI_KEYS))
      if (!ai.ok) throw new BoomailError('BAD_REQUEST', ai.errors[0].message, { field: ai.errors[0].path })
      const { since, before, unseen, flagged, header: hdr, countOnly } = ai.value
      const needle = String(q).toLowerCase().trim()
      const addrs = list => list.map(a => `${a.name} <${a.address}>`).join(', ')
      const fields = {
        from: m => addrs(m.info.from),
        to: m => addrs(m.info.to),
        cc: m => addrs(m.info.cc),
        subject: m => m.info.subject,
        body: m => (m._body ??= bodyText(m.info.bin, m.info.root))
      }
      const use = where === 'all' ? Object.values(fields)
        : where === 'people' ? [fields.from, fields.to, fields.cc] : [fields[where]]
      const quick = String(filter || '').toLowerCase().trim()
      const quickFields = [fields.subject, fields.from, fields.to]
      const hdrName = hdr?.name.toLowerCase()
      const hdrValue = hdr?.value.toLowerCase()
      const extra = m => (since === undefined || sentDay(m) >= since) &&
        (before === undefined || sentDay(m) < before) &&
        (unseen === undefined || m.flags.has('seen') !== unseen) &&
        (flagged === undefined || m.flags.has('flagged') === flagged) &&
        (!hdr || m.info.root.headers.some(([k, v]) => k === hdrName && decodeWords(v).toLowerCase().includes(hdrValue)))
      const hits = [...f.messages.values()].filter(m => (!needle || use.some(get => get(m).toLowerCase().includes(needle))) &&
        (!quick || quickFields.some(get => get(m).toLowerCase().includes(quick))) && extra(m))
      if (countOnly) return { uidValidity: f.uidValidity, uids: [], count: hits.length }
      return { uidValidity: f.uidValidity, uids: hits.sort(sorter('date', 'desc')).map(m => m.uid) }
    },

    // BODY.PEEK[HEADER]: the header block with its blank line, as UTF-8.
    async fetchHeaders(folder, uids) {
      const f = folderOf(folder)
      const headers = checkUids(uids).map(uid => f.messages.get(uid)).filter(Boolean)
        .map(m => ({ uid: m.uid, raw: utf8.decode(m.raw.subarray(0, m.info.root.headerEnd)) }))
      return { uidValidity: f.uidValidity, headers }
    },

    async summaries(folder, uids) {
      const f = folderOf(folder)
      const messages = checkUids(uids).map(uid => f.messages.get(uid)).filter(Boolean).map(m => summary(m))
      return { uidValidity: f.uidValidity, messages }
    },

    async watch(folder, listener) {
      const f = folderOf(folder)
      const path = f.path
      const fn = e => {
        if (e.folder === path) setImmediate(() => { try { listener(e) } catch { /* listener errors stay with the listener */ } })
      }
      u.events.on('change', fn)
      watchers.add(fn)
      return {
        stop: async () => {
          u.events.off('change', fn)
          watchers.delete(fn)
        }
      }
    },

    async close() {
      for (const fn of watchers) u.events.off('change', fn)
      watchers.clear()
      closed = true
    }
  }
  return store
}

// Puts a message in a user's folder as if it arrived by SMTP. Watchers get a
// "new" event. For tests and the dev "new mail" button.
export function deliver(world, login, raw, { folder = 'INBOX', flags = [], date = new Date() } = {}) {
  const u = world.user(login)
  if (!u) throw notFound(`User ${login}`)
  const f = u.folders.get(folder)
  if (!f || f.noSelect) throw notFound(`Folder ${folder}`)
  const m = newMessage(f, raw, { flags, date })
  notify(u, 'new', f.path, [m.uid])
  return { uid: m.uid, uidValidity: f.uidValidity }
}
