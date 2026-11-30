// The fakes pass the shared adapter suites from shared/adapters.js.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mailStoreSuite, submitterSuite, sieveStoreSuite } from '#shared/adapters.js'
import { createFakeWorld, createMailStore, createSubmitter, createSieveStore } from '../index.js'

const t = { describe, it, expect, beforeAll, afterAll }
const world = createFakeWorld()
const login = { user: 'test@example.com', password: 'test', config: { world } }

mailStoreSuite(t, () => createMailStore(login), { timeout: 2000, ai: true })
submitterSuite(t, () => createSubmitter(login), { timeout: 2000 })
sieveStoreSuite(t, () => createSieveStore(login), { timeout: 2000 })

// The same suites for the user with real-looking folders.
const joe = { user: 'JO@example.com', password: 'boo', config: { world } }
mailStoreSuite(t, () => createMailStore(joe), { timeout: 2000, ai: true })
submitterSuite(t, () => createSubmitter(joe), { sender: 'quotes@jo.example.com', refused: 'nobody@example.com', recipient: 'ann@example.com', timeout: 2000 })
sieveStoreSuite(t, () => createSieveStore(joe), { timeout: 2000 })
