// The fake mail server's state: users, folders, messages, Sieve scripts and
// sent mail, all in memory. Every fake adapter for one user shares the same
// state, as connections to one real server would.
//
// Fixtures live in test/fixtures/mail/:
//   config.json                 users, passwords, owned addresses, folders;
//                               uidValidity (optional) pins the user's values:
//                               INBOX gets it, each next folder in the list +1
//   <user>/<folder path>/*.eml  messages, loaded in file name order
//   <user>/<folder path>/flags.json   { "file.eml": ["seen", ...] } (optional)
//   <user>/_sieve/<name>.sieve  Sieve scripts
//
// A world loads each user's fixtures the first time that user is used. Tests
// make their own world with createFakeWorld() so they do not share state.

import { EventEmitter } from 'node:events'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BoomailError } from '#shared/errors.js'
import { FLAG_NAMES } from '#shared/adapters.js'
import { envelope, parseDate } from './mime.js'

export const DEFAULT_FIXTURES = 'test/fixtures/mail'
export const DEFAULT_MAX_MESSAGE = 50 * 1024 * 1024
export const DEFAULT_MAX_SCRIPT = 1024 * 1024

const ROLE_NAMES = {
  drafts: ['drafts', 'draft'],
  sent: ['sent', 'sent items', 'sent messages', 'sent mail'],
  trash: ['trash', 'deleted items', 'deleted messages'],
  spam: ['spam'],
  junk: ['junk', 'junk e-mail', 'junk mail'],
  archive: ['archive', 'archives']
}

let uidValiditySeed = 1762000000

export function createFakeWorld({ fixturesDir, config: inline } = {}) {
  const dir = resolve(fixturesDir || process.env.BOOMAIL_FIXTURES || DEFAULT_FIXTURES)
  let config = inline
  if (!config) {
    const file = join(dir, 'config.json')
    config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { users: {} }
  }
  const users = new Map()
  const world = {
    dir,
    config,
    maxMessageSize: config.maxMessageSize || DEFAULT_MAX_MESSAGE,
    maxScriptSize: config.maxScriptSize || DEFAULT_MAX_SCRIPT,
    outbox: [], // every message the fake Submitter accepted, for tests

    // The user's state, loaded from fixtures on first use. null when the
    // user is unknown.
    user(login) {
      const name = String(login || '').toLowerCase()
      if (users.has(name)) return users.get(name)
      const def = config.users?.[name]
      if (!def) return null
      const u = loadUser(dir, name, def)
      users.set(name, u)
      return u
    },

    // Checks the login. Throws AUTH_FAILED like a real server.
    login(login, password) {
      const u = world.user(login)
      if (!u || (u.password !== undefined && u.password !== password)) {
        throw new BoomailError('AUTH_FAILED', 'Wrong address or password.')
      }
      return u
    },

    // Every user that receives mail at address (owned exactly or by a
    // wildcard entry).
    recipients(address) {
      return Object.keys(config.users || {}).filter(name => owns(config.users[name], name, address))
    },

    owns(login, address) {
      const name = String(login || '').toLowerCase()
      const def = config.users?.[name]
      return !!def && owns(def, name, address)
    },

    reset() { users.clear(); world.outbox.length = 0 }
  }
  return world
}

function owns(def, login, address) {
  const a = String(address || '').toLowerCase().trim()
  const at = a.lastIndexOf('@')
  if (at < 1) return false
  const domain = a.slice(at)
  const list = def.owns || [login]
  return list.some(e => {
    const x = String(e).toLowerCase()
    if (x.startsWith('*@')) return domain === x.slice(1)
    if (x.startsWith('@')) return domain === x
    return a === x
  })
}

function newUidValidity() {
  return ++uidValiditySeed
}

export function newFolder(path, { subscribed = true, noSelect = false, role = null } = {}) {
  return { path, subscribed, noSelect, role, uidValidity: newUidValidity(), uidNext: 1, messages: new Map() }
}

// A stored message. info (envelope, MIME tree) is parsed on first use.
export function newMessage(folder, raw, { flags = [], date } = {}) {
  const bytes = new Uint8Array(raw)
  const m = {
    uid: folder.uidNext++,
    raw: bytes,
    flags: new Set(flags.filter(f => FLAG_NAMES.includes(f))),
    internalDate: date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date(),
    _info: null,
    get info() { return this._info || (this._info = envelope(this.raw)) }
  }
  folder.messages.set(m.uid, m)
  return m
}

export function copyMessage(msg, target) {
  const m = newMessage(target, msg.raw, { flags: [...msg.flags], date: msg.internalDate })
  m._info = msg._info
  return m
}

function guessRole(path, delimiter, taken) {
  if (path.toUpperCase() === 'INBOX') return 'inbox'
  const last = path.split(delimiter).pop().toLowerCase()
  for (const [role, names] of Object.entries(ROLE_NAMES)) {
    if (!taken.has(role) && names.includes(last)) return role
  }
  return null
}

// Gives each folder a role: from config first, then by name. One folder per role.
export function assignRoles(u) {
  const taken = new Set()
  for (const f of u.folders.values()) {
    f.role = u.roles[f.path] || null
    if (f.role) taken.add(f.role)
  }
  for (const f of u.folders.values()) {
    if (f.role) continue
    f.role = guessRole(f.path, u.delimiter, taken)
    if (f.role) taken.add(f.role)
  }
}

function loadUser(dir, name, def) {
  const delimiter = def.delimiter || '.'
  const u = {
    name,
    password: def.password,
    delimiter,
    roles: { ...(def.roles || {}) },
    folders: new Map(),
    scripts: new Map(),
    active: null,
    sent: [],
    events: new EventEmitter()
  }
  u.events.setMaxListeners(0)
  const noSelect = new Set(def.noSelect || [])
  const unsubscribed = new Set(def.unsubscribed || [])
  const paths = [...new Set(['INBOX', ...(def.folders || [])])]
  for (const p of paths) {
    u.folders.set(p, newFolder(p, { noSelect: noSelect.has(p), subscribed: !unsubscribed.has(p) }))
  }
  // Parents that the list skipped become group folders, as on a real server.
  for (const p of [...u.folders.keys()]) {
    const segs = p.split(delimiter)
    for (let i = 1; i < segs.length; i++) {
      const parent = segs.slice(0, i).join(delimiter)
      if (!u.folders.has(parent)) u.folders.set(parent, newFolder(parent, { noSelect: true }))
    }
  }
  // Pinned uidValidity, so fixtures and tests can name refs. Later folders
  // (created or re-created) get values above the pinned ones.
  if (Number.isInteger(def.uidValidity) && def.uidValidity > 0) {
    let n = def.uidValidity
    for (const f of u.folders.values()) f.uidValidity = n++
    uidValiditySeed = Math.max(uidValiditySeed, n - 1)
  }
  assignRoles(u)

  const userDir = join(dir, name)
  for (const f of u.folders.values()) {
    const fdir = join(userDir, f.path)
    if (f.noSelect || !existsSync(fdir)) continue
    const flagFile = join(fdir, 'flags.json')
    const flags = existsSync(flagFile) ? JSON.parse(readFileSync(flagFile, 'utf8')) : {}
    for (const file of readdirSync(fdir).filter(x => x.endsWith('.eml')).sort()) {
      const raw = readFileSync(join(fdir, file))
      const m = newMessage(f, raw, { flags: flags[file] || [] })
      m.internalDate = m.info.date || new Date('2026-01-01T00:00:00Z')
      const rcvd = /^Received:.*;\s*(.+)$/m.exec(m.info.bin.slice(0, m.info.root.headerEnd))
      const d = rcvd && parseDate(rcvd[1])
      if (d) m.internalDate = d
    }
  }

  const sieveDir = join(userDir, '_sieve')
  if (existsSync(sieveDir)) {
    for (const file of readdirSync(sieveDir).filter(x => x.endsWith('.sieve')).sort()) {
      u.scripts.set(file.slice(0, -6), readFileSync(join(sieveDir, file), 'utf8'))
    }
  }
  if (def.activeScript && u.scripts.has(def.activeScript)) u.active = def.activeScript
  return u
}

// Tells watchers of one folder what changed (the fake IDLE).
export function notify(u, type, folder, uids) {
  if (!uids.length) return
  u.events.emit('change', { type, folder, uids: [...uids] })
}

let defaultWorld = null

// The world that core's adapter factory uses when BOOMAIL_BACKEND=fake.
export function getDefaultWorld(options) {
  if (!defaultWorld) defaultWorld = createFakeWorld(options)
  return defaultWorld
}

export function resetDefaultWorld() {
  defaultWorld = null
}

// The world for an adapter config: config.world, else the default world
// built from config.fixturesDir.
export function worldFor(config = {}) {
  return config.world || getDefaultWorld({ fixturesDir: config.fixturesDir })
}
