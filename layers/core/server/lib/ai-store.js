// The AI store behind useAiStore(event) (contract: shared/ai-store.js).
// Files of one user, in <dataDir>/users/<address>/ai/ (dirs 0700, files 0600):
//   key.enc               {v, iv, tag, data}: the provider key, AES-256-GCM
//                         under the server secret (ai-secret.js), with the
//                         address as additional data, so a file copied to
//                         another user does not open
//   memory.md, instructions.md, contacts/<address>.md, domains/<domain>.md
//   usage.jsonl           one usageLine per turn, compaction, job or title
//   chats/<id>.json       { v, data }: one saved chat, plain JSON
//   chats/<id>.meta.json  its chatSummary (the list reads only these)
//   chats/<id>.txt        its searchable text (searchChats reads these)
// Writes go to a temp file in the same directory, then rename(), like prefs.
// The writes of one chat run one after another in this process (chatLock),
// so a title saved while a turn saves the chat is not lost.

import { mkdir, readFile, rename, rm, stat, readdir, appendFile, open } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname, resolve, sep } from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import * as s from '#shared/schema.js'
import { BoomailError } from '#shared/errors.js'
import { normalizeLogin, userDir } from '#shared/prefs/index.js'
import {
  MEMORY_SCOPES, memoryFile, checkMemoryText, last4, usageLine, monthId,
  CHATS_DIR, MAX_CHAT_BYTES, chatSummary, checkChatId, cleanChatTitle, searchTerms, chatMatches, chatSnippet
} from '#shared/ai-store.js'

export const KEY_FILE = 'key.enc'
export const USAGE_FILE = 'usage.jsonl'
const KEY_VERSION = 1

const iso = d => new Date(d).toISOString().replace(/\.\d+Z$/, 'Z')

// <dataDir>/users/<address>/ai
export function aiDir(dataDir, user) {
  return join(dataDir, userDir(user), 'ai')
}

// true when the user has a key file (no decryption).
export function hasAiKey(dataDir, user) {
  try {
    return existsSync(join(aiDir(dataDir, user), KEY_FILE))
  } catch {
    return false
  }
}

const aad = user => Buffer.from(`boomail ai key v${KEY_VERSION} ${normalizeLogin(user)}`)

export function encryptKey(plain, key, user) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  c.setAAD(aad(user))
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return { v: KEY_VERSION, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }
}

// Throws on a bad file, a changed file or another secret.
export function decryptKey(box, key, user) {
  if (!box || box.v !== KEY_VERSION || typeof box.iv !== 'string' || typeof box.tag !== 'string' || typeof box.data !== 'string') {
    throw new Error('not a key file')
  }
  const iv = Buffer.from(box.iv, 'base64')
  const tag = Buffer.from(box.tag, 'base64')
  // A short tag would weaken the check: only the full 16 bytes are accepted.
  if (iv.length !== 12 || tag.length !== 16) throw new Error('not a key file')
  const d = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  d.setAAD(aad(user))
  d.setAuthTag(tag)
  return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8')
}

function valid(schema, value) {
  const r = s.check(schema, value)
  if (!r.ok) {
    const first = r.errors[0]
    throw new BoomailError('BAD_REQUEST', first.message, { field: first.path || undefined, detail: r.errors })
  }
  return r.value
}

// Writes text to path through a temp file and rename(). Mode 0600.
export async function writeAtomic(path, text) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const fh = await open(tmp, 'wx', 0o600)
    try {
      await fh.writeFile(text)
      await fh.sync()
    } finally {
      await fh.close()
    }
    await rename(tmp, path)
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

// One chain of writes per chat file, in this process.
const chatLocks = new Map()
function chatLock(path, fn) {
  const prev = chatLocks.get(path) || Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.catch(() => {})
  chatLocks.set(path, tail)
  tail.then(() => { if (chatLocks.get(path) === tail) chatLocks.delete(path) })
  return run
}

const CHAT_VERSION = 1

// updatedAt of chat saves, strictly increasing per user in this process, so
// "newest first" and the AI layer's newer-copy check never see a tie.
const lastStamp = new Map()
function chatStamp(dir, after) {
  const t = Math.max(Date.now(), (lastStamp.get(dir) || 0) + 1, after ? Date.parse(after) + 1 : 0)
  lastStamp.set(dir, t)
  return new Date(t).toISOString()
}

const saveFailed = err => new BoomailError('INTERNAL', 'Cannot save your AI settings.', { cause: err })
const readFailed = err => new BoomailError('INTERNAL', 'Cannot read your AI settings.', { cause: err })

async function statOrNull(path) {
  try {
    return await stat(path)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw readFailed(err)
  }
}

// Options: dataDir, user, secretKey() -> Buffer(32) (called only when the
// key is read or written).
export function createAiStore({ dataDir, user, secretKey }) {
  if (!dataDir || !user) throw new Error('createAiStore needs dataDir and user.')
  const dir = aiDir(dataDir, user)
  const keyPath = join(dir, KEY_FILE)
  const usagePath = join(dir, USAGE_FILE)

  // The path of a memory file; memoryFile() already refused bad keys, and
  // the path must still be inside dir.
  const pathOf = rel => {
    const p = resolve(dir, rel)
    if (!p.startsWith(resolve(dir) + sep)) throw new BoomailError('BAD_REQUEST', 'Bad memory key.', { field: 'key' })
    return p
  }

  async function readBox() {
    let raw
    try {
      raw = await readFile(keyPath, 'utf8')
    } catch (err) {
      if (err.code === 'ENOENT') return null
      throw readFailed(err)
    }
    try {
      return JSON.parse(raw)
    } catch {
      return {}
    }
  }

  const unreadable = () => new BoomailError('AI_KEY_INVALID', 'The saved key cannot be read. Enter it again.')

  async function getKey() {
    const box = await readBox()
    if (!box) return null
    const key = secretKey()
    try {
      return decryptKey(box, key, user)
    } catch {
      throw unreadable()
    }
  }

  async function keyInfo() {
    const st = await statOrNull(keyPath)
    if (!st) return { set: false, last4: null, updatedAt: null }
    let plain = null
    try {
      plain = await getKey()
    } catch (err) {
      if (err.code !== 'AI_KEY_INVALID') throw err
    }
    return { set: true, last4: last4(plain), updatedAt: iso(st.mtime) }
  }

  async function doc(scope, key, rel) {
    const def = MEMORY_SCOPES[scope]
    const path = pathOf(rel)
    let text = ''
    let st = null
    try {
      text = await readFile(path, 'utf8')
      st = await stat(path)
    } catch (err) {
      if (err.code !== 'ENOENT') throw readFailed(err)
    }
    return { scope, key: def.dir ? key : null, text, size: Buffer.byteLength(text), max: def.max, updatedAt: st ? iso(st.mtime) : null }
  }

  // ---- saved chats

  const chatsDir = join(dir, CHATS_DIR)
  const chatPaths = id => {
    checkChatId(id)
    const base = join(chatsDir, id)
    return { data: `${base}.json`, meta: `${base}.meta.json`, text: `${base}.txt` }
  }

  async function readJson(path) {
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch (err) {
      if (err.code === 'ENOENT' || err instanceof SyntaxError) return null
      throw readFailed(err)
    }
  }

  async function readText(path) {
    try {
      return await readFile(path, 'utf8')
    } catch (err) {
      if (err.code === 'ENOENT') return ''
      throw readFailed(err)
    }
  }

  // The checked summary of a chat, or null (missing or broken).
  async function chatInfo(id) {
    const meta = await readJson(chatPaths(id).meta)
    const r = s.check(chatSummary, meta)
    return r.ok && r.value.id === id ? r.value : null
  }

  async function chatIds() {
    let names = []
    try {
      names = await readdir(chatsDir)
    } catch (err) {
      if (err.code !== 'ENOENT') throw readFailed(err)
    }
    return names.filter(n => n.endsWith('.meta.json')).map(n => n.slice(0, -'.meta.json'.length))
      .filter(id => { try { checkChatId(id); return true } catch { return false } })
  }

  async function listChats() {
    const out = []
    for (const id of await chatIds()) {
      const c = await chatInfo(id)
      if (c) out.push(c)
    }
    return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id.localeCompare(b.id)))
  }

  async function removeChat(id) {
    const p = chatPaths(id)
    return chatLock(p.meta, async () => {
      const had = !!(await statOrNull(p.meta)) || !!(await statOrNull(p.data))
      try {
        // The summary first: a chat without one is not listed.
        for (const f of [p.meta, p.data, p.text]) await rm(f, { force: true })
      } catch (err) {
        throw saveFailed(err)
      }
      return had
    })
  }

  async function writeMeta(path, meta) {
    await writeAtomic(path, JSON.stringify(valid(chatSummary, meta)) + '\n')
  }

  return {
    getKey,
    keyInfo,

    async setKey(key) {
      if (typeof key !== 'string' || key.length < 8 || /\s/.test(key)) throw new BoomailError('BAD_REQUEST', 'Not a key.', { field: 'key' })
      const box = encryptKey(key, secretKey(), user)
      try {
        await writeAtomic(keyPath, JSON.stringify(box) + '\n')
      } catch (err) {
        throw saveFailed(err)
      }
      return keyInfo()
    },

    async removeKey() {
      try {
        await rm(keyPath, { force: true })
      } catch (err) {
        throw saveFailed(err)
      }
    },

    async read(scope, key) {
      const rel = memoryFile(scope, key)
      return doc(scope, key, rel)
    },

    async write(scope, key, text) {
      const rel = memoryFile(scope, key)
      checkMemoryText(scope, text)
      const path = pathOf(rel)
      try {
        if (text === '' && MEMORY_SCOPES[scope].dir) await rm(path, { force: true })
        else await writeAtomic(path, text)
      } catch (err) {
        throw saveFailed(err)
      }
      return doc(scope, key, rel)
    },

    async list() {
      const out = []
      for (const scope of ['user', 'instructions']) {
        const st = await statOrNull(pathOf(MEMORY_SCOPES[scope].file))
        out.push({ scope, key: null, size: st ? st.size : 0, updatedAt: st ? iso(st.mtime) : null })
      }
      const files = []
      for (const [scope, def] of Object.entries(MEMORY_SCOPES)) {
        if (!def.dir) continue
        let names = []
        try {
          names = await readdir(join(dir, def.dir))
        } catch (err) {
          if (err.code !== 'ENOENT') throw readFailed(err)
        }
        for (const name of names) {
          if (!name.endsWith('.md')) continue
          const key = name.slice(0, -3)
          let rel
          try { rel = memoryFile(scope, key) } catch { continue }
          files.push({ scope, key, rel })
        }
      }
      files.sort((a, b) => a.rel.localeCompare(b.rel))
      for (const f of files) {
        const st = await statOrNull(pathOf(f.rel))
        if (st?.isFile()) out.push({ scope: f.scope, key: f.key, size: st.size, updatedAt: iso(st.mtime) })
      }
      return out
    },

    async appendUsage(line) {
      const v = valid(usageLine, { ...line, time: line?.time ?? iso(Date.now()) })
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await appendFile(usagePath, JSON.stringify(v) + '\n', { mode: 0o600 })
      } catch (err) {
        throw saveFailed(err)
      }
    },

    async readUsage(month) {
      valid(monthId, month)
      let raw = ''
      try {
        raw = await readFile(usagePath, 'utf8')
      } catch (err) {
        if (err.code !== 'ENOENT') throw readFailed(err)
      }
      const out = []
      for (const l of raw.split('\n')) {
        if (!l.trim()) continue
        let v
        try { v = JSON.parse(l) } catch { continue }
        const r = s.check(usageLine, v)
        if (!r.ok) continue
        if (new Date(r.value.time).toISOString().slice(0, 7) === month) out.push(r.value)
      }
      return out
    },

    listChats,
    chatInfo,

    async searchChats(q, { limit = 50 } = {}) {
      const terms = searchTerms(q)
      const out = []
      for (const c of await listChats()) {
        const text = await readText(chatPaths(c.id).text)
        if (!chatMatches(terms, c.title, text)) continue
        out.push({ ...c, snippet: terms.length ? chatSnippet(terms, text) : '' })
        if (out.length >= limit) break
      }
      return out
    },

    async readChat(id) {
      const p = chatPaths(id)
      const info = await chatInfo(id)
      if (!info) return null
      const box = await readJson(p.data)
      if (!box || box.v !== CHAT_VERSION || box.data === undefined) return null
      return { ...info, data: box.data }
    },

    async writeChat(id, { title = '', createdAt, model = '', turns = 0, text = '', data } = {}) {
      const p = chatPaths(id)
      const body = JSON.stringify({ v: CHAT_VERSION, data: data ?? null }) + '\n'
      const words = String(text)
      const size = Buffer.byteLength(body) + Buffer.byteLength(words)
      if (size > MAX_CHAT_BYTES) throw new BoomailError('TOO_LARGE', `A saved chat is limited to ${MAX_CHAT_BYTES / 1024 / 1024} MB. Compact it or start a new chat.`, { field: 'data' })
      return chatLock(p.meta, async () => {
        const old = await chatInfo(id)
        // Milliseconds: the AI layer compares updatedAt to find a newer copy.
        const now = chatStamp(dir, old?.updatedAt)
        const meta = {
          id,
          title: old?.titleAuto ? old.title : cleanChatTitle(title),
          titleAuto: !!old?.titleAuto,
          createdAt: old?.createdAt || (createdAt ? new Date(createdAt).toISOString() : now),
          updatedAt: now,
          turns,
          model: String(model).slice(0, 200),
          size
        }
        try {
          await writeAtomic(p.data, body)
          await writeAtomic(p.text, words)
          await writeMeta(p.meta, meta)
        } catch (err) {
          throw isSaveError(err) ? err : saveFailed(err)
        }
        return valid(chatSummary, meta)
      })
    },

    async setChatTitle(id, title) {
      const p = chatPaths(id)
      const t = cleanChatTitle(title)
      if (!t) throw new BoomailError('BAD_REQUEST', 'Give a title.', { field: 'title' })
      return chatLock(p.meta, async () => {
        const old = await chatInfo(id)
        if (!old) return null
        const meta = { ...old, title: t, titleAuto: true }
        try {
          await writeMeta(p.meta, meta)
        } catch (err) {
          throw isSaveError(err) ? err : saveFailed(err)
        }
        return meta
      })
    },

    removeChat,

    async removeAllChats() {
      let n = 0
      let names = []
      try {
        names = await readdir(chatsDir)
      } catch (err) {
        if (err.code !== 'ENOENT') throw readFailed(err)
      }
      const ids = new Set(names.map(f => f.replace(/(\.meta)?\.(json|txt)$/, '')))
      for (const id of ids) {
        try { checkChatId(id) } catch { continue }
        if (await removeChat(id)) n++
      }
      return n
    }
  }
}

const isSaveError = err => err instanceof BoomailError
