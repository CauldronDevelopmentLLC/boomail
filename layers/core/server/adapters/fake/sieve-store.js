// In-memory SieveStore (shared/adapters.js, SIEVE_STORE). Scripts are kept
// per user. checkScript and putScript use checkSieve() like CHECKSCRIPT.

import { BoomailError } from '#shared/errors.js'
import { worldFor } from './world.js'
import { checkSieve } from './sieve-check.js'

export async function createSieveStore({ user, password, config = {} } = {}) {
  const world = worldFor(config)
  const u = world.login(user, password)
  return sieveStoreFor(world, u)
}

export function sieveStoreFor(world, u) {
  let closed = false
  const open = () => {
    if (closed) throw new BoomailError('MAIL_SERVER', 'The connection is closed.')
  }

  return {
    async listScripts() {
      open()
      return [...u.scripts.keys()].sort().map(name => ({ name, active: name === u.active }))
    },

    async getScript(name) {
      open()
      return u.scripts.has(name) ? u.scripts.get(name) : null
    },

    async checkScript(content) {
      open()
      return checkSieve(content)
    },

    async putScript(name, content) {
      open()
      if (typeof name !== 'string' || !name || /[\0\r\n/]/.test(name) || name.length > 200) {
        throw new BoomailError('SIEVE_ERROR', 'The script name is not allowed.', { detail: { line: null } })
      }
      const text = String(content ?? '')
      if (new TextEncoder().encode(text).length > world.maxScriptSize) {
        throw new BoomailError('TOO_LARGE', 'The script is too large.')
      }
      const r = checkSieve(text)
      if (!r.ok) {
        const first = r.errors[0]
        throw new BoomailError('SIEVE_ERROR', first.line ? `Line ${first.line}: ${first.message}` : first.message,
          { detail: { line: first.line, errors: r.errors } })
      }
      u.scripts.set(name, text)
    },

    async setActive(name) {
      open()
      if (!name) { u.active = null; return }
      if (!u.scripts.has(name)) throw new BoomailError('NOT_FOUND', `Script ${name} not found.`)
      u.active = name
    },

    async deleteScript(name) {
      open()
      if (!u.scripts.has(name)) throw new BoomailError('NOT_FOUND', `Script ${name} not found.`)
      if (u.active === name) throw new BoomailError('SIEVE_ERROR', 'The active script cannot be deleted.', { detail: { line: null } })
      u.scripts.delete(name)
    },

    async close() {
      closed = true
    }
  }
}
