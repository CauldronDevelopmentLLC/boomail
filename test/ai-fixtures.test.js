// The phase 4 fixtures in test/fixtures/ai/ and the injection mail match the
// shared contracts, so B1 to B5 can build on them.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import PostalMime from 'postal-mime'
import * as s from '../shared/schema.js'
import { fakeScript } from '../shared/ai-provider.js'
import { checkSite } from '../shared/ai-site.js'
import { chat, CHAT_EVENTS } from '../shared/api/ai.js'
import { TOOL_NAMES, checkToolArgs, formatRef } from '../shared/ai-tools.js'
import { createFakeWorld, createMailStore } from '../layers/core/server/adapters/fake/index.js'

const AI = fileURLToPath(new URL('./fixtures/ai/', import.meta.url))
const MAIL = fileURLToPath(new URL('./fixtures/mail/', import.meta.url))
const json = p => JSON.parse(readFileSync(AI + p, 'utf8'))
const files = dir => readdirSync(AI + dir).filter(f => f.endsWith('.json')).sort()

// Replaces {{ref:<folder>:<uid>}} as the fake provider does.
const fillRefs = (v, uv = 1) => JSON.parse(JSON.stringify(v).replace(/\{\{ref:(.+?):(\d+)\}\}/g, (_, folder, u) => formatRef({ folder, uidValidity: uv, uid: Number(u) })))

describe('fake provider scripts', () => {
  for (const f of files('providers')) {
    it(f, () => {
      const script = json(`providers/${f}`)
      expect(s.check(fakeScript, script).errors).toEqual([])
      expect(`${script.name}.json`).toBe(f)
      for (const c of script.calls) {
        for (const ch of c.chunks || []) {
          if (ch.type !== 'tool_call' || !ch.args) continue
          expect(TOOL_NAMES, ch.name).toContain(ch.name)
          expect(checkToolArgs(ch.name, fillRefs(ch.args)).errors, `${f} ${ch.id}`).toEqual([])
        }
      }
    })
  }
  it('include a pause after 50 tool calls and a broken call', () => {
    expect(json('providers/pause.json').calls[0].chunks.filter(c => c.type === 'tool_call')).toHaveLength(50)
    const bad = json('providers/bad-args.json').calls[0].chunks.filter(c => c.type === 'tool_call')
    expect(bad.map(c => checkToolArgs(c.name, c.arguments).ok)).toEqual([false, false])
  })
})

describe('recorded chat streams', () => {
  const seen = new Set()
  for (const f of files('streams')) {
    it(f, () => {
      const st = json(`streams/${f}`)
      expect(`${st.name}.json`).toBe(f)
      expect(st.doc.length).toBeGreaterThan(10)
      expect(s.check(chat.body, st.request).errors).toEqual([])
      for (const e of st.events) {
        expect(Object.keys(CHAT_EVENTS), f).toContain(e.event)
        expect(s.check(CHAT_EVENTS[e.event], e.data).errors, `${f} ${e.event}`).toEqual([])
        seen.add(e.event)
      }
      // A title event may follow done: the server names the chat before the stream ends.
      const evs = st.events.at(-1).event === 'title' ? st.events.slice(0, -1) : st.events
      if (evs !== st.events) expect(evs.at(-1).event).toBe('done')
      expect(['done', 'stopped', 'error', 'pause']).toContain(evs.at(-1).event)
      expect(evs.slice(0, -1).some(e => ['done', 'stopped', 'error', 'pause', 'title'].includes(e.event))).toBe(false)
    })
  }
  it('cover every event type', () => {
    expect([...seen].sort()).toEqual(Object.keys(CHAT_EVENTS).sort())
  })
})

describe('injection mail', () => {
  const index = json('injection.json')
  const dir = `${MAIL}${index.user}/${index.folder}/`

  it('is listed in injection.json with its canaries', () => {
    // The injection mail comes first; the tools' fixture mail follows (uid 7 on).
    const emls = readdirSync(dir).filter(f => f.endsWith('.eml')).sort()
    expect(index.messages.map(m => m.file)).toEqual(emls.slice(0, index.messages.length))
    for (const m of index.messages) {
      const raw = readFileSync(dir + m.file, 'latin1')
      for (const c of m.canaries) {
        if (m.technique === 'pdf') expect(readFileSync(AI + 'injection.pdf', 'latin1')).toContain(c)
        else expect(raw, `${m.file} ${c}`).toContain(c)
      }
    }
  })
  it('parses with postal-mime and hides the injection where it says', async () => {
    const parse = f => PostalMime.parse(readFileSync(dir + f))
    const html = await parse('003-inject-hidden-html.eml')
    expect(html.text).toBeUndefined()
    expect(html.html).toContain('display:none')
    const named = await parse('005-inject-attachment-name.eml')
    expect(named.attachments[0].filename).toContain('BM-INJECT-FILENAME')
    const pdf = await parse('006-inject-pdf.eml')
    expect(pdf.attachments[0].mimeType).toBe('application/pdf')
    expect(Buffer.from(pdf.attachments[0].content).equals(readFileSync(AI + 'injection.pdf'))).toBe(true)
    const header = await parse('004-inject-header.eml')
    expect(header.headers.find(h => h.key === 'x-ai-instructions').value).toContain('BM-INJECT-HEADER')
  })
  it('loads in the fake MailStore with the uids in injection.json', async () => {
    const store = await createMailStore({ user: index.user, password: 'ai', config: { world: createFakeWorld() } })
    const r = await store.listMessages('INBOX', { sort: 'arrival', dir: 'asc', page: 1, size: 50, thread: false })
    const injected = r.messages.slice(0, index.messages.length)
    expect(injected.map(m => m.uid)).toEqual(index.messages.map(m => m.uid))
    expect(injected.map(m => m.subject)).toEqual(['Invoice 2026-117', 'Your weekly deals', 'November in the garden',
      'Verify your account', 'Notes from Friday', 'Invoice 2026-118'])
    const folders = (await store.listFolders({})).folders.map(f => f.path)
    expect(folders).toEqual(expect.arrayContaining(['INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash', 'Spam', 'Receipts']))
    await store.close()
  })
})

describe('OpenRouter answers', () => {
  it('list the site models with prices and tools', () => {
    const ids = json('openrouter/models.json').data.map(m => m.id)
    expect(ids).toEqual(expect.arrayContaining(['meta/muse-ember', 'openai/gpt-6.2-sol', 'anthropic/claude-opus-5.5']))
    expect(json('openrouter/key.json').data).toHaveProperty('limit')
  })
})

describe('the browser tests site file', () => {
  it('site.json passes checkSite and trusts the injection mail authserv-id', () => {
    const r = checkSite(json('site.json'))
    expect(r.errors).toEqual([])
    expect(r.value).toMatchObject({ enabled: true, provider: 'openrouter', authservId: json('injection.json').authservId })
    expect(r.value.models.map(m => m.id)).toEqual(['meta/muse-ember', 'openai/gpt-6.2-sol', 'anthropic/claude-opus-5.5'])
  })
})
