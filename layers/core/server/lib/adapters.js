// The adapter factory. BOOMAIL_BACKEND=real|fake picks
// layers/core/server/adapters/real/index.js or .../fake/index.js. Each module
// exports createMailStore, createSubmitter and createSieveStore, called as
// create*({ user, password, config }) (shared/adapters.js). The modules load
// on first use, so core starts even when one backend is not built.

import { BoomailError, isBoomailError } from '#shared/errors.js'
import { MAIL_STORE, SUBMITTER, SIEVE_STORE } from '#shared/adapters.js'

export const KINDS = Object.freeze({
  mailStore: { def: MAIL_STORE, factory: 'createMailStore' },
  submitter: { def: SUBMITTER, factory: 'createSubmitter' },
  sieve: { def: SIEVE_STORE, factory: 'createSieveStore' }
})

const DEFAULT_LOADERS = {
  real: () => import('../adapters/real/index.js'),
  fake: () => import('../adapters/fake/index.js')
}
let loaders = { ...DEFAULT_LOADERS }

// Tests: setLoader('fake', async () => ({ createMailStore, ... })). No argument restores the defaults.
export function setLoader(backend, fn) {
  if (!backend) loaders = { ...DEFAULT_LOADERS }
  else loaders[backend] = fn
}

export async function createAdapter(kind, { backend, user, password, config }) {
  const k = KINDS[kind]
  if (!k) throw new Error(`Unknown adapter ${kind}`)
  const load = loaders[backend]
  if (!load) throw new Error(`Unknown backend ${backend}`)
  let mod
  try {
    mod = await load()
  } catch (err) {
    throw new BoomailError('INTERNAL', `The ${backend} mail backend is not available.`, { cause: err })
  }
  const create = mod[k.factory] || mod.default?.[k.factory]
  if (typeof create !== 'function') {
    throw new BoomailError('INTERNAL', `The ${backend} backend has no ${k.factory}.`)
  }
  return create({ user, password, config })
}

// An adapter with every method of def whose real object opens on first use.
// open() returns a promise for the adapter. close() is left to core.
export function lazyAdapter(def, open) {
  const out = {}
  for (const name of Object.keys(def.methods)) {
    if (name === 'close') {
      out.close = async () => {}
      continue
    }
    out[name] = async (...args) => {
      const a = await open()
      return a[name](...args)
    }
  }
  return Object.freeze(out)
}

// Turns a thrown value into a BoomailError. Unknown errors from a mail
// server become MAIL_SERVER.
export function asMailError(err) {
  if (isBoomailError(err)) return err
  return new BoomailError('MAIL_SERVER', 'The mail server did not answer.', { cause: err })
}
