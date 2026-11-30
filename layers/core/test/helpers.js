// Test helpers for core's server tests: a fake backend module whose
// MailStore checks the password, and temp directories.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BoomailError } from '#shared/errors.js'
import { stubAdapter } from '#shared/server-helpers.js'
import { MAIL_STORE, SUBMITTER, SIEVE_STORE } from '#shared/adapters.js'

export const PASSWORD = 'secret pw'

export const TREE = {
  delimiter: '.',
  folders: [
    { path: 'INBOX', name: 'INBOX', parent: null, level: 0, role: 'inbox', total: 3, unseen: 1, subscribed: true, noSelect: false },
    { path: 'INBOX.Trash', name: 'Trash', parent: 'INBOX', level: 1, role: 'trash', total: 0, unseen: 0, subscribed: true, noSelect: false }
  ]
}

// A backend module like layers/core/server/adapters/fake/index.js.
// log records factory calls and closes.
export function fakeBackend(log = []) {
  return {
    async createMailStore({ user, password, config }) {
      log.push({ create: 'mailStore', user, password, config })
      if (password !== PASSWORD) throw new BoomailError('AUTH_FAILED', 'NO [AUTHENTICATIONFAILED]')
      return stubAdapter(MAIL_STORE, {
        status: async () => ({ total: 3, unseen: 1, uidValidity: 1, uidNext: 4 }),
        listFolders: async ({ sizes } = {}) => sizes
          ? { ...TREE, folders: TREE.folders.map(f => ({ ...f, size: 100 })) }
          : TREE,
        close: async () => { log.push({ close: 'mailStore', user }) }
      })
    },
    async createSubmitter({ user }) {
      log.push({ create: 'submitter', user })
      return stubAdapter(SUBMITTER, { close: async () => { log.push({ close: 'submitter', user }) } })
    },
    async createSieveStore({ user, password }) {
      log.push({ create: 'sieve', user, password })
      return stubAdapter(SIEVE_STORE, {
        listScripts: async () => [],
        close: async () => { log.push({ close: 'sieve', user }) }
      })
    }
  }
}

export function tempDir(prefix = 'boomail-core-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

// The boomail_sid cookie from a Set-Cookie header, as "boomail_sid=...".
export function sidCookie(res) {
  const raw = res.headers.get('set-cookie') || ''
  const m = raw.match(/boomail_sid=([^;]*)/)
  return m ? `boomail_sid=${m[1]}` : null
}
