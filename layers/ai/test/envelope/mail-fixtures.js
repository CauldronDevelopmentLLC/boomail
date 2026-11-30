// A small in-memory MailStore for the B2 tests, built from the .eml files in
// test/fixtures/mail/<user>/. It implements the read methods the tools use
// (with the phase 4 search criteria and fetchHeaders, as shared/adapters.js
// describes them) and records every call. Write methods only record, so a
// test can prove no tool calls one.

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import PostalMime from 'postal-mime'
import { BoomailError } from '#shared/errors.js'
import { FLAG_NAMES, MAIL_STORE } from '#shared/adapters.js'

export const FIXTURES = fileURLToPath(new URL('../../../../test/fixtures/mail/', import.meta.url))
export const UID_VALIDITY = 1762000001

const enc = new TextEncoder()
const dec = new TextDecoder()

function roleOf(path) {
  const last = path.split('.').pop().toLowerCase()
  if (path.toUpperCase() === 'INBOX') return 'inbox'
  return { sent: 'sent', drafts: 'drafts', trash: 'trash', spam: 'spam', junk: 'junk', archive: 'archive' }[last] || null
}

const headerBlock = raw => {
  const s = dec.decode(raw)
  const m = /\r?\n\r?\n/.exec(s)
  return m ? s.slice(0, m.index + m[0].length / 2) : s
}

async function parse(raw, flags, fallbackDate) {
  const email = await PostalMime.parse(raw)
  const flat = list => (list || []).flatMap(a => (a.group ? a.group : [a])).map(a => ({ name: a.name || '', address: a.address || '' }))
  const headers = email.headers || []
  const get = k => headers.filter(h => h.key === k).map(h => h.value).join(', ')
  const d = new Date(get('date'))
  const date = Number.isNaN(d.getTime()) ? fallbackDate : d.toISOString()
  const ct = (headers.find(h => h.key === 'content-type')?.value || '').toLowerCase()
  return {
    from: flat(email.from ? [email.from] : []),
    to: flat(email.to),
    cc: flat(email.cc),
    subject: email.subject || '',
    date,
    body: (email.text || '') + ' ' + String(email.html || '').replace(/<[^>]+>/g, ' '),
    headers,
    get,
    attachment: ct.startsWith('multipart/mixed'),
    flags: new Set(flags)
  }
}

// messages: { [folder]: [{ raw: Uint8Array | string, flags?: [] }] }, or
// user: a fixture user whose folders are read from disk (and from
// config.json: its folders, noSelect, and a pinned uidValidity that each
// folder takes in turn). folders adds empty or noSelect folders:
// [{ path, noSelect }].
export async function createFixtureStore({ user, messages = {}, folders = [], uidValidity = UID_VALIDITY } = {}) {
  const data = new Map()
  const validity = new Map()
  const uidValidityOf = path => validity.get(path) ?? uidValidity
  const config = user ? JSON.parse(readFileSync(join(FIXTURES, 'config.json'), 'utf8')).users?.[user] : null
  if (config) {
    for (const [i, path] of (config.folders || []).entries()) {
      data.set(path, [])
      if (config.uidValidity) validity.set(path, config.uidValidity + i)
    }
    for (const path of config.noSelect || []) folders = [...folders, { path, noSelect: true }]
  }
  const add = async (folder, raw, flags = []) => {
    if (!data.has(folder)) data.set(folder, [])
    const list = data.get(folder)
    const bytes = typeof raw === 'string' ? enc.encode(raw) : raw
    const uid = list.length + 1
    list.push({ uid, raw: bytes, ...(await parse(bytes, flags, '2026-01-01T00:00:00.000Z')) })
  }
  if (user) {
    const dir = join(FIXTURES, user)
    const dirs = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('_')).map(d => d.name)
    for (const folder of dirs.sort()) {
      const fdir = join(dir, folder)
      const flagsFile = join(fdir, 'flags.json')
      const flags = existsSync(flagsFile) ? JSON.parse(readFileSync(flagsFile, 'utf8')) : {}
      if (!data.has(folder)) data.set(folder, [])
      for (const f of readdirSync(fdir).filter(n => n.endsWith('.eml')).sort()) {
        await add(folder, new Uint8Array(readFileSync(join(fdir, f))), flags[f] || [])
      }
    }
  }
  for (const [folder, list] of Object.entries(messages)) {
    if (!data.has(folder)) data.set(folder, [])
    for (const m of list) await add(folder, m.raw, m.flags)
  }
  const noSelect = new Set()
  for (const f of folders) {
    if (!data.has(f.path)) data.set(f.path, [])
    if (f.noSelect) noSelect.add(f.path)
  }

  const calls = []
  const folderOf = path => {
    if (!data.has(path) || noSelect.has(path)) throw new BoomailError('NOT_FOUND', `No folder ${path}.`)
    return data.get(path)
  }
  const msgOf = (path, uid) => {
    const m = folderOf(path).find(x => x.uid === uid)
    if (!m) throw new BoomailError('NOT_FOUND', 'No such message.')
    return m
  }
  const newest = list => [...list].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.uid - a.uid))
  const summary = m => ({
    uid: m.uid, from: m.from, to: m.to, cc: m.cc, subject: m.subject, date: m.date, size: m.raw.length,
    flags: Object.fromEntries(FLAG_NAMES.map(f => [f, m.flags.has(f)])), attachment: m.attachment, depth: 0
  })
  const has = (hay, q) => String(hay).toLowerCase().includes(String(q).toLowerCase())
  const addrText = list => list.map(a => `${a.name} <${a.address}>`).join(', ')
  const fields = {
    from: m => addrText(m.from), to: m => addrText(m.to), cc: m => addrText(m.cc), subject: m => m.subject, body: m => m.body
  }
  const matchWhere = (m, q, where) => {
    if (!q) return true
    const keys = where === 'all' ? ['from', 'to', 'cc', 'subject', 'body'] : where === 'people' ? ['from', 'to', 'cc'] : [where]
    return keys.some(k => has(fields[k](m), q))
  }
  const day = m => m.date.slice(0, 10)

  const impl = {
    async listFolders() {
      return {
        delimiter: '.',
        folders: [...data.keys()].map(path => {
          const list = data.get(path)
          return {
            path, name: path.split('.').pop(), parent: null, level: 0, role: roleOf(path),
            total: list.length, unseen: list.filter(m => !m.flags.has('seen')).length, subscribed: true, noSelect: noSelect.has(path)
          }
        })
      }
    },
    async status(path) {
      const list = folderOf(path)
      return { total: list.length, unseen: list.filter(m => !m.flags.has('seen')).length, uidValidity: uidValidityOf(path), uidNext: list.length + 1 }
    },
    async listMessages(path, { page = 1, size = 50, q = '' } = {}) {
      const list = newest(folderOf(path)).filter(m => !q.trim() || ['from', 'to', 'subject'].some(k => has(fields[k](m), q)))
      return { uidValidity: uidValidityOf(path), total: list.length, messages: list.slice((page - 1) * size, page * size).map(summary) }
    },
    async fetchMessage(path, uid) {
      const m = msgOf(path, uid)
      return { uid, uidValidity: uidValidityOf(path), flags: FLAG_NAMES.filter(f => m.flags.has(f)), size: m.raw.length, internalDate: m.date, raw: m.raw }
    },
    async search(path, { q = '', where = 'all', since, before, unseen, flagged, header, countOnly = false } = {}) {
      const list = newest(folderOf(path)).filter(m => matchWhere(m, q, where) &&
        (!since || day(m) >= since) && (!before || day(m) < before) &&
        (unseen === undefined || unseen === !m.flags.has('seen')) &&
        (flagged === undefined || flagged === m.flags.has('flagged')) &&
        (!header || m.headers.some(h => h.key === header.name.toLowerCase() && has(h.value, header.value))))
      const v = uidValidityOf(path)
      return countOnly ? { uidValidity: v, uids: [], count: list.length } : { uidValidity: v, uids: list.map(m => m.uid) }
    },
    async summaries(path, uids) {
      const list = folderOf(path)
      return { uidValidity: uidValidityOf(path), messages: uids.map(u => list.find(m => m.uid === u)).filter(Boolean).map(summary) }
    },
    async fetchHeaders(path, uids) {
      const list = folderOf(path)
      return { uidValidity: uidValidityOf(path), headers: uids.map(u => list.find(m => m.uid === u)).filter(Boolean).map(m => ({ uid: m.uid, raw: headerBlock(m.raw) })) }
    }
  }
  // Every other MailStore method only records.
  for (const name of Object.keys(MAIL_STORE.methods)) impl[name] ||= async () => (name === 'moveMessages' || name === 'copyMessages' ? { uids: [] } : undefined)

  const recorded = {}
  for (const [name, fn] of Object.entries(impl)) recorded[name] = (...args) => { calls.push(name); return fn(...args) }
  // The ref of a message, with its folder's uidValidity.
  const refOf = (path, uid) => `${path}/${uidValidityOf(path)}/${uid}`
  return { store: recorded, calls, data, refOf }
}
