// The real adapters pass the shared adapter suites (shared/adapters.js).
// Here they talk to scripted Dovecot, Postfix and Pigeonhole servers over
// fake sockets. The same suites run against the real servers on staging
// (see staging.test.js).

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mailStoreSuite, submitterSuite, sieveStoreSuite } from '#shared/adapters.js'
import { createMailStore, createSubmitter, createSieveStore } from '../index.js'
import { createDovecotSim } from '../../../protocols/test/dovecot-sim.js'
import { createPostfixSim } from '../../../protocols/test/postfix-sim.js'
import { createSieveSim } from '../../../protocols/test/sieve-sim.js'

const t = { describe, it, expect, beforeAll, afterAll }
const user = 'test@example.com'
const password = 'secret'

const dovecot = createDovecotSim({ users: { [user]: password } })
// The default submission service: loopback 127.0.0.1:10587, AUTH without TLS.
const postfix = createPostfixSim({ users: { [user]: password }, owns: { [user]: [user] }, requireTls: false })
const sieve = createSieveSim({ users: { [user]: password } })

const config = {
  imap: { connect: dovecot.connect, timeout: 5000 },
  smtp: { connect: postfix.connect, upgrade: postfix.upgrade, timeout: 5000 },
  sieve: { connect: sieve.connect, timeout: 5000 }
}

describe('real adapters on scripted servers', () => {
  mailStoreSuite(t, () => createMailStore({ user, password, config }), { timeout: 5000, ai: true })
  submitterSuite(t, () => createSubmitter({ user, password, config }), { sender: user, refused: 'someone@elsewhere.example', recipient: user, timeout: 5000 })
  sieveStoreSuite(t, () => createSieveStore({ user, password, config }), { timeout: 5000 })
})
