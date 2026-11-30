// Temp uploads for one session (compose attachments). Data is written to
// <uploadDir>/<session-id>/<upload-id>, mode 0600; names and types stay in
// memory. Without a dir (tests) the data stays in memory.
// Uploads go away on remove(), at logout, when the session ends, or after 24 h.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, isAbsolute, resolve, parse } from 'node:path'
import { BoomailError } from '#shared/errors.js'
import { randomId } from './crypto.js'

export function createUploads({ dir = null, now = () => Date.now() } = {}) {
  const items = new Map()

  const notFound = () => new BoomailError('NOT_FOUND', 'Upload not found.')
  const pub = ({ id, name, size, type }) => ({ id, name, size, type })

  function drop(id) {
    const u = items.get(id)
    if (!u) return false
    items.delete(id)
    if (dir) rmSync(join(dir, id), { force: true })
    return true
  }

  return {
    // file: { name, type, data: Uint8Array } -> { id, name, size, type }
    add({ name, type = 'application/octet-stream', data }) {
      if (!(data instanceof Uint8Array)) throw new BoomailError('BAD_REQUEST', 'Upload data must be bytes.')
      const id = randomId(12)
      const u = { id, name: String(name || 'file'), type: String(type || 'application/octet-stream'), size: data.length, createdAt: now() }
      if (dir) {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        writeFileSync(join(dir, id), data, { mode: 0o600 })
      } else {
        u.data = data
      }
      items.set(id, u)
      return pub(u)
    },
    get(id) {
      const u = items.get(id)
      if (!u) throw notFound()
      const data = dir ? new Uint8Array(readFileSync(join(dir, id))) : u.data
      return { ...pub(u), data }
    },
    remove(id) {
      if (!drop(id)) throw notFound()
    },
    list: () => [...items.values()].map(pub),
    removeOlderThan(ms) {
      const t = now()
      for (const u of [...items.values()]) if (t - u.createdAt >= ms) drop(u.id)
    },
    clear() {
      items.clear()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  }
}

// Removes everything inside dir (not dir itself). Refuses an empty path, a
// relative path and a filesystem root. Symlinks are removed, not followed.
// Returns the number of entries removed; 0 when dir does not exist.
export function clearUploadRoot(dir) {
  if (typeof dir !== 'string' || !dir.trim()) throw new Error('uploadDir is empty.')
  if (!isAbsolute(dir)) throw new Error(`uploadDir must be an absolute path, not ${dir}.`)
  const root = resolve(dir)
  if (root === parse(root).root) throw new Error(`uploadDir must not be ${root}.`)
  let names
  try {
    names = readdirSync(root)
  } catch (err) {
    if (err.code === 'ENOENT') return 0
    throw err
  }
  for (const name of names) rmSync(join(root, name), { recursive: true, force: true })
  return names.length
}
