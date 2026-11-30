// The fake mail backends, used when BOOMAIL_BACKEND=fake. Each factory takes
// { user, password, config } like the real ones and resolves to an adapter
// that matches shared/adapters.js. Wrong passwords reject with AUTH_FAILED.
//
// config.world       a world from createFakeWorld() (tests); else the
//                    process-wide default world
// config.fixturesDir fixture directory for the default world
//                    (default $BOOMAIL_FIXTURES or test/fixtures/mail)
//
// Every adapter for one user shares that user's state, as connections to
// one server would. deliver() drops a message in a folder and fires the
// "new" watch event, standing in for incoming mail.

export { createMailStore, deliver } from './mail-store.js'
export { createSubmitter } from './submitter.js'
export { createSieveStore } from './sieve-store.js'
export { checkSieve } from './sieve-check.js'
export { createFakeWorld, getDefaultWorld, resetDefaultWorld } from './world.js'
