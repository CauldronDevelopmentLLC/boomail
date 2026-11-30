// The real SieveStore (shared/adapters.js, SIEVE_STORE) on boomail's
// ManageSieve client, talking to Dovecot Pigeonhole on 127.0.0.1:4190.

import { BoomailError } from '#shared/errors.js'
import { ManageSieveClient } from '../../protocols/managesieve.js'
import { sieveOptions } from './config.js'

export class RealSieveStore {
  constructor({ user, password, config = {} }) {
    this.options = { ...sieveOptions(config), user, password }
    this.client = null
    this.connecting = null
    this.chain = Promise.resolve()
    this.closed = false
  }

  async connection() {
    if (this.closed) throw new BoomailError('MAIL_SERVER', 'The Sieve store is closed.')
    if (this.client && !this.client.closed) return this.client
    if (!this.connecting) {
      const c = new ManageSieveClient(this.options)
      this.connecting = c.connect().then(() => {
        this.client = c
        return c
      }).finally(() => {
        this.connecting = null
      })
    }
    return this.connecting
  }

  run(fn) {
    const r = this.chain.then(async () => fn(await this.connection()))
    this.chain = r.catch(() => {})
    return r
  }

  listScripts() {
    return this.run(c => c.listScripts())
  }

  getScript(name) {
    return this.run(c => c.getScript(name))
  }

  checkScript(content) {
    return this.run(c => c.checkScript(content))
  }

  putScript(name, content) {
    return this.run(async c => {
      await c.putScript(name, content)
      return null
    })
  }

  setActive(name) {
    return this.run(async c => {
      await c.setActive(name || '')
      return null
    })
  }

  deleteScript(name) {
    return this.run(async c => {
      await c.deleteScript(name)
      return null
    })
  }

  async close() {
    if (this.closed) return null
    this.closed = true
    await this.chain
    const c = this.client || (this.connecting && (await this.connecting.catch(() => null)))
    await c?.logout().catch(() => {})
    return null
  }
}

// Resolves to a logged-in SieveStore.
export async function createSieveStore(opts) {
  const sv = new RealSieveStore(opts)
  await sv.connection()
  return sv
}
