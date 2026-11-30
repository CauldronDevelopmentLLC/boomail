// The reader routes against core's fake MailStore and Submitter with the
// shared fixture mail (test/fixtures/mail), so part numbers and parsing
// agree with what the fake server sends.

import { describe, it, expect, beforeAll } from 'vitest'
import { fileURLToPath } from 'node:url'
import { callRoute, setServerStubs } from '#test/contract.js'
import { get, partBytes, source, mdn } from '#shared/api/mail.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { createFakeWorld, createMailStore, createSubmitter } from '#layers/core/server/adapters/fake/index.js'
import getHandler from '../../server/api/message.get.js'
import partHandler from '../../server/api/message/part.get.js'
import sourceHandler from '../../server/api/message/source.get.js'
import mdnHandler from '../../server/api/mdn.post.js'

const fixturesDir = fileURLToPath(new URL('../../../../test/fixtures/mail', import.meta.url))
const USER = 'jo@example.com'

let store, submitter
beforeAll(async () => {
  const world = createFakeWorld({ fixturesDir })
  const config = { world }
  store = await createMailStore({ user: USER, password: 'boo', config })
  submitter = await createSubmitter({ user: USER, password: 'boo', config })
  setServerStubs({
    user: USER,
    mailStore: store,
    submitter,
    prefs: { ...defaultPrefs(), identities: { addresses: [{ email: USER, name: 'Jo Example', default: true }] } }
  })
})

const read = (folder, uid) => callRoute(get, getHandler, { query: { folder, uid } })

async function bySubject(folder, re) {
  const { messages } = await store.listMessages(folder, { sort: 'arrival', dir: 'asc', page: 1, size: 500, thread: false })
  const m = messages.find(x => re.test(x.subject))
  if (!m) throw new Error(`No message matching ${re} in ${folder}`)
  return m.uid
}

describe('reader routes on the fake backend', () => {
  it('every fixture message in every folder matches the contract', async () => {
    const { folders } = await store.listFolders({})
    let n = 0
    for (const f of folders.filter(x => !x.noSelect)) {
      const { messages } = await store.listMessages(f.path, { sort: 'arrival', dir: 'asc', page: 1, size: 500, thread: false })
      for (const m of messages) {
        const res = await read(f.path, m.uid)
        expect(res.status, `${f.path} ${m.uid}`).toBe(200)
        for (const p of res.body.parts) {
          const part = await callRoute(partBytes, partHandler, { query: { folder: f.path, uid: m.uid, part: p.part } })
          expect(part.status, `${f.path} ${m.uid} part ${p.part}`).toBe(200)
        }
        n++
      }
    }
    expect(n).toBeGreaterThan(20)
  })

  it('serves the cid image the HTML points at', async () => {
    const uid = await bySubject('INBOX', /garden/i)
    const { body } = await read('INBOX', uid)
    expect(body.html).toContain('cid:tomato-1@example.org')
    const p = body.parts.find(x => x.contentId === 'tomato-1@example.org')
    const res = await callRoute(partBytes, partHandler, { query: { folder: 'INBOX', uid, part: p.part } })
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.body[1]).toBe(0x50) // P of PNG
  })

  it('returns the source', async () => {
    const uid = await bySubject('INBOX', /lunch/i)
    const res = await callRoute(source, sourceHandler, { query: { folder: 'INBOX', uid } })
    expect(res.body).toContain('Message-ID: <lunch-1@example.com>')
  })

  it('reads list headers', async () => {
    const uid = await bySubject('Lists.FSB', /Meeting moved/)
    const { body } = await read('Lists.FSB', uid)
    expect(body.list.post).toBe('mailto:fsb@lists.example.org')
    expect(body.list.unsubscribe).toBe('https://lists.example.org/mailman/options/fsb')
  })

  it('sends a read receipt once', async () => {
    const uid = await bySubject('INBOX', /door codes/)
    expect((await read('INBOX', uid)).body.mdn.to.address).toBe('office@example.com')
    const res = await callRoute(mdn, mdnHandler, { body: { folder: 'INBOX', uid } })
    expect(res.status).toBe(204)
    expect((await read('INBOX', uid)).body.mdn).toBe(null)
    expect((await callRoute(mdn, mdnHandler, { body: { folder: 'INBOX', uid } })).status).toBe(400)
  })
})
