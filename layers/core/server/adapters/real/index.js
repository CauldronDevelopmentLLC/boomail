// The real mail adapters. Core picks these when BOOMAIL_BACKEND=real.
//
//   import { createMailStore, createSubmitter, createSieveStore } from '#layers/core/server/adapters/real/index.js'
//   const store = await createMailStore({ user, password, config })
//
// The factories are async. createMailStore and createSieveStore log in
// before they resolve, so a wrong password rejects with AUTH_FAILED.
// createSubmitter connects on the first send. See config.js for the config keys.

export { createMailStore, RealMailStore } from './mail-store.js'
export { createSubmitter, RealSubmitter } from './submitter.js'
export { createSieveStore, RealSieveStore } from './sieve-store.js'
export { DEFAULT_CONFIG } from './config.js'
