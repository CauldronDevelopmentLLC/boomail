// The shared adapter suites against a real Dovecot, Postfix and Pigeonhole:
// on staging (milestone 2.2), or on the local servers from tools/localmail
// (milestone 2.0). Skipped unless BOOMAIL_STAGING_USER and
// BOOMAIL_STAGING_PASSWORD are set; unit tests never contact a mail server.
//
// Staging:
//   BOOMAIL_STAGING_USER=test@example.com BOOMAIL_STAGING_PASSWORD=... npx vitest run layers/core/server/adapters/real/test/staging.test.js
// Local servers (tools/localmail):
//   eval "$(node tools/localmail/localmail.js env)"
//   BOOMAIL_STAGING_USER=$BOOMAIL_LOCAL_USER BOOMAIL_STAGING_PASSWORD=$BOOMAIL_LOCAL_PASSWORD npx vitest run layers/core/server/adapters/real/test/staging.test.js
//
// Where the servers are (defaults: the server's own loopback ports):
//   NUXT_MAIL_IMAP_HOST/PORT (143), NUXT_MAIL_SMTP_HOST/PORT (10587),
//   NUXT_MAIL_SMTP_STARTTLS (false), NUXT_MAIL_SIEVE_HOST/PORT (4190).
// Optional: BOOMAIL_STAGING_SENDER (an owned address), BOOMAIL_STAGING_REFUSED
// (an address the login does not own), BOOMAIL_STAGING_TLS_SERVERNAME (the
// name on the certificate, only when STARTTLS is on).
// BOOMAIL_LOCALMAIL_SMTP=smtp-sink: the SMTP server is Postfix's smtp-sink,
// which accepts every sender, so the refused-sender test is skipped.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mailStoreSuite, submitterSuite, sieveStoreSuite, testMessage } from '#shared/adapters.js'
import { createMailStore, createSubmitter, createSieveStore } from '../index.js'

const env = process.env
const user = env.BOOMAIL_STAGING_USER
const password = env.BOOMAIL_STAGING_PASSWORD
const sink = env.BOOMAIL_LOCALMAIL_SMTP === 'smtp-sink'
const t = { describe, it, expect, beforeAll, afterAll }

const section = (host, port, extra = {}) => {
  const out = { ...extra }
  if (env[host]) out.host = env[host]
  if (env[port]) out.port = Number(env[port])
  return out
}
const config = {
  imap: section('NUXT_MAIL_IMAP_HOST', 'NUXT_MAIL_IMAP_PORT'),
  smtp: section('NUXT_MAIL_SMTP_HOST', 'NUXT_MAIL_SMTP_PORT', {
    ...(env.NUXT_MAIL_SMTP_STARTTLS ? { starttls: ['1', 'true'].includes(env.NUXT_MAIL_SMTP_STARTTLS) } : {}),
    ...(env.BOOMAIL_STAGING_TLS_SERVERNAME ? { tls: { servername: env.BOOMAIL_STAGING_TLS_SERVERNAME } } : {})
  }),
  sieve: section('NUXT_MAIL_SIEVE_HOST', 'NUXT_MAIL_SIEVE_PORT')
}

// smtp-sink cannot refuse a sender: skip that one test and say why.
const tSubmit = sink
  ? {
      ...t,
      it: (name, fn, timeout) => (/refused sender/.test(name)
        ? it.skip(`${name} (skipped: smtp-sink accepts every sender; tested on staging)`, fn, timeout)
        : it(name, fn, timeout))
    }
  : t

describe.skipIf(!user || !password)('real adapters on real servers (skipped: set BOOMAIL_STAGING_USER and BOOMAIL_STAGING_PASSWORD)', () => {
  mailStoreSuite(t, () => createMailStore({ user, password, config }), { timeout: 30000, ai: true })
  submitterSuite(tSubmit, () => createSubmitter({ user, password, config }), {
    sender: env.BOOMAIL_STAGING_SENDER || user,
    refused: env.BOOMAIL_STAGING_REFUSED || 'someone@elsewhere.example',
    recipient: user,
    timeout: 30000
  })
  sieveStoreSuite(t, () => createSieveStore({ user, password, config }), { timeout: 30000 })

  // Reading mail on the shared command connection must reach the IDLE
  // connection (live unseen counts), and status() on the open folder must be
  // fresh. Uses a test folder, removed at the end.
  describe('flag changes and counts', () => {
    let store
    const folder = `INBOX.bm-flags-${Math.random().toString(36).slice(2, 8)}`
    beforeAll(async () => {
      store = await createMailStore({ user, password, config })
      await store.createFolder(folder)
    }, 30000)
    afterAll(async () => {
      await store?.deleteFolder(folder).catch(() => {})
      await store?.close()
    }, 30000)

    it('reports \\Seen set on the shared connection as a flags change, with fresh counts', async () => {
      const { uid } = await store.appendMessage(folder, testMessage({ subject: 'Flag me' }), {})
      // Open the folder on the command connection, as the list does.
      await store.listMessages(folder, { sort: 'arrival', dir: 'desc', page: 1, size: 50 })
      expect((await store.status(folder)).unseen).toBe(1)
      const events = []
      const w = await store.watch(folder, e => events.push(e))
      try {
        await store.setFlags(folder, [uid], { add: ['seen'] })
        // status() on the selected folder reflects the change at once.
        expect((await store.status(folder)).unseen).toBe(0)
        const until = Date.now() + 10000
        while (!events.some(e => e.type === 'flags') && Date.now() < until) await new Promise(r => setTimeout(r, 50))
        expect(events.find(e => e.type === 'flags')).toMatchObject({ folder, uids: [uid] })
        await store.setFlags(folder, [uid], { remove: ['seen'] })
        expect((await store.status(folder)).unseen).toBe(1)
      } finally {
        await w.stop()
      }
    }, 30000)
  })
})
