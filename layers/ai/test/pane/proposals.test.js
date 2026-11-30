// @vitest-environment happy-dom
// The proposal cards (draft, moves, job) from the recorded streams.

import { describe, it, expect, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { apiError } from '#shared/plugins.js'

import AiPane from '../../components/pane/AiPane.vue'
import { COMPOSE_WAIT } from '../../components/proposals/AiProposalDraft.vue'
import { chat } from '../../stores/chat.js'
import { parseRef } from '#shared/ai-tools.js'
import { href } from '#shared/routes.js'
import { pluginStubs, mountWith, events, chatCalls, makeRouter, proposalOf } from './helpers.js'

let stubs, router

// stream: a fixture name, or (body) => a name or a list of events.
const play = (stream, body) => {
  const v = typeof stream === 'function' ? stream(body) : stream
  return Array.isArray(v) ? structuredClone(v) : events(v)
}

async function run(stream, { api = {}, prefs, before, router: makeOwn } = {}) {
  stubs = pluginStubs({ api: { 'ai.chat': body => play(stream, body), ...api }, prefs })
  if (before) before(stubs)
  router = makeOwn ? makeOwn() : makeRouter()
  const w = mountWith(AiPane, { stubs, router })
  await flushPromises()
  const ta = w.find('textarea')
  await ta.setValue('Go')
  await ta.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  return w
}

const card = (w, kind) => w.find(`[data-card="${kind}"]`)
const buttons = el => el.findAll('[data-widget="bm-button"]').map(b => b.attributes('data-action'))
const click = async (w, action) => {
  const c = w.findAllComponents({ name: 'BmButton' }).find(b => b.attributes('data-action') === action)
  if (!c) throw new Error(`No button ${action}`)
  c.vm.$emit('click')
  await flushPromises()
}

beforeEach(() => {
  chat.reset()
})

// The recorded draft: a reply to a message, so Open in compose always
// covers the reply path. Other modes are the same proposal with another mode.
const draft = proposalOf('draft-proposal')

// A stream whose draft proposal is changed by fn.
const withDraft = fn => events('draft-proposal').map(e => (e.event === 'proposal' ? { ...e, data: { proposal: fn(structuredClone(e.data.proposal)) } } : e))

// A fake compose page: on router.push of a /compose URL it publishes the
// draft it loaded (mode and source from the URL, unless publish overrides)
// and serves insert and replace, recording the calls in got.
// reload: like the real page on a query change: the route watcher stops the
// old editor in a microtask, and the message loads later.
function fakeCompose(s, { publish, serve = true, reload } = {}) {
  const got = { insert: [], replace: [] }
  const load = (mode, source) => {
    s.$pageContext.set('compose', { view: 'compose', draft: publish ? publish({ mode, source }) : { mode, source } })
    if (serve) s.$pageContext.serve({ insert: (t, o) => got.insert.push([t, o]), replace: f => got.replace.push(f) })
  }
  const onPush = url => {
    const u = new URL(url, 'http://x')
    if (u.pathname !== '/compose') return
    const q = Object.fromEntries(u.searchParams)
    const mode = q.mode || 'new'
    const source = q.folder ? { folder: q.folder, uid: Number(q.uid) } : null
    if (!reload) return load(mode, source)
    // Later than the pane's own nextTick: the worst case.
    setTimeout(() => {
      reload()
      setTimeout(() => load(mode, source), 5)
    }, 5)
  }
  return { got, onPush }
}

async function openCompose(stream, opts = {}) {
  let compose
  const w = await run(() => stream, {
    ...opts,
    router: opts.router || (() => makeRouter(url => compose.onPush(url))),
    before: s => {
      compose = fakeCompose(s, opts.compose)
      opts.before?.(s)
    }
  })
  return { w, got: compose.got }
}

const recipients = p => ({ to: p.to.join(', '), cc: p.cc.join(', ') })

describe('draft card', () => {
  it('the recorded draft is a reply to a message', () => {
    expect(draft).toMatchObject({ kind: 'draft', mode: 'reply' })
    expect(draft.to.length).toBeGreaterThan(0)
    expect(parseRef(draft.ref)).toBeTruthy()
  })

  it('outside compose, a reply card shows the subject and text, says what Open in compose does, and has only that button', async () => {
    const w = await run(() => 'draft-proposal')
    const c = card(w, 'draft')
    expect(c.text()).toContain('Draft: reply')
    expect(c.text()).toContain(`Subject${draft.subject}`)
    expect(c.find('pre').text()).toBe(draft.body)
    // Compose picks To, Cc and From for a reply, so the card does not show them.
    expect(c.find('dl').text()).not.toContain('To')
    expect(c.find('dl').text()).not.toContain('From')
    const subject = draft.subject.replace(/^\s*((re|fwd?)\s*:\s*)+/i, '')
    expect(c.text()).toContain(`Open in compose opens a reply to "${subject}" with this text at the top, above the quote and signature. Compose picks To, Cc and From. Nothing is sent.`)
    expect(buttons(c)).toEqual(['open-compose'])
  })

  for (const [mode, composeMode] of [['reply', 'reply'], ['replyAll', 'reply-all']]) {
    it(`${mode}: opens a normal ${composeMode} compose and puts the text at the top; To, Cc, From and Subject stay compose's`, async () => {
      const p = { ...draft, mode }
      const { w, got } = await openCompose(withDraft(x => ({ ...x, mode })))
      await click(w, 'open-compose')
      const src = parseRef(p.ref)
      expect(router.pushed).toEqual([href('compose', { mode: composeMode, folder: src.folder, uid: src.uid })])
      expect(router.pushed[0]).toBe(`/compose?mode=${composeMode}&folder=${encodeURIComponent(src.folder)}&uid=${src.uid}`)
      expect(got.insert).toEqual([[p.body, { at: 'top' }]])
      expect(got.replace).toEqual([])
      expect(card(w, 'draft').text()).toContain('Opened in compose with this text at the top.')
      expect(chat.items.find(i => i.kind === 'proposal').state).toBe('done')
      expect(stubs.calls.filter(c => c.id.startsWith('compose.'))).toEqual([])
    })
  }

  it('forward with recipients: opens a forward, sets To and Cc, then the text at the top', async () => {
    const stream = withDraft(x => ({ ...x, mode: 'forward', subject: 'Fwd: Invoice 2026-117', to: ['ann@example.com'], cc: ['bob@example.com'] }))
    const { w, got } = await openCompose(stream)
    const c = card(w, 'draft')
    expect(c.text()).toContain('Open in compose opens a forward of "Invoice 2026-117" to the recipients shown, with this text at the top.')
    expect(c.find('dl').text()).toContain('Toann@example.com')
    await click(w, 'open-compose')
    const src = parseRef(draft.ref)
    expect(router.pushed).toEqual([href('compose', { mode: 'forward', folder: src.folder, uid: src.uid })])
    expect(got.replace).toEqual([{ to: 'ann@example.com', cc: 'bob@example.com' }])
    expect(got.insert).toEqual([[draft.body, { at: 'top' }]])
  })

  it('forward without recipients: no replace, says to add them in compose', async () => {
    const { w, got } = await openCompose(withDraft(x => ({ ...x, mode: 'forward', to: [], cc: [] })))
    expect(card(w, 'draft').text()).toContain('Add the recipients in compose.')
    await click(w, 'open-compose')
    expect(got.replace).toEqual([])
    expect(got.insert).toEqual([[draft.body, { at: 'top' }]])
  })

  it('new: opens a new compose, sets To, Cc, Subject and From, then the text at the top', async () => {
    const stream = withDraft(x => ({ ...x, mode: 'new', ref: null, inReplyTo: null, references: [], subject: 'Lunch', to: ['ann@example.com'] }))
    const { w, got } = await openCompose(stream)
    const c = card(w, 'draft')
    expect(c.text()).toContain('Open in compose opens a new message with the recipients, subject and text shown.')
    expect(c.find('dl').text()).toContain(`From${draft.from}`)
    await click(w, 'open-compose')
    expect(router.pushed).toEqual(['/compose?mode=new'])
    expect(got.replace).toEqual([{ to: 'ann@example.com', cc: '', subject: 'Lunch', from: draft.from }])
    expect(got.insert).toEqual([[draft.body, { at: 'top' }]])
  })

  it('new without From: replace leaves From to compose', async () => {
    const { w, got } = await openCompose(withDraft(x => ({ ...x, mode: 'new', ref: null, from: '' })))
    await click(w, 'open-compose')
    expect(got.replace).toEqual([{ ...recipients(draft), subject: draft.subject }])
  })

  it('guards against another compose: wrong source or mode adds nothing', async () => {
    COMPOSE_WAIT.ms = 50
    const other = { folder: 'INBOX', uid: 999 }
    const settle = async () => { await new Promise(r => setTimeout(r, 80)); await flushPromises() }
    const { w, got } = await openCompose(withDraft(x => x), { compose: { publish: ({ mode }) => ({ mode, source: other }) } })
    await click(w, 'open-compose')
    await settle()
    expect(got.insert).toEqual([])
    expect(got.replace).toEqual([])
    expect(card(w, 'draft').text()).toContain('Compose shows another message, so nothing was added. The text is still here.')
    expect(card(w, 'draft').find('pre').text()).toBe(draft.body)
    expect(chat.items.find(i => i.kind === 'proposal').state).toBe('open')

    chat.reset()
    const r2 = await openCompose(withDraft(x => ({ ...x, mode: 'new', ref: null })), { compose: { publish: () => ({ mode: 'reply', source: other }) } })
    await click(r2.w, 'open-compose')
    await settle()
    expect(r2.got.insert).toEqual([])
    expect(card(r2.w, 'draft').text()).toContain('Compose shows another message')
    COMPOSE_WAIT.ms = 15000
  })

  it('a compose already open on another message cannot answer: the pane waits for the new one', async () => {
    let offOld
    const old = []
    const { w, got } = await openCompose(withDraft(x => x), {
      compose: { reload: () => offOld() },
      before: s => {
        // The old compose: it serves until the route change reloads it.
        s.$pageContext.set('compose', { view: 'compose', draft: { mode: 'reply', source: { folder: 'INBOX', uid: 999 } } })
        offOld = s.$pageContext.serve({ insert: t => old.push(t), replace: f => old.push(f) })
      }
    })
    await click(w, 'open-compose')
    await new Promise(r => setTimeout(r, 20))
    await flushPromises()
    expect(old).toEqual([])
    expect(got.insert).toEqual([[draft.body, { at: 'top' }]])
    expect(card(w, 'draft').text()).toContain('Opened in compose')
  })

  it('compose never serves (message gone or slow): a clear note, the text stays, the card stays open', async () => {
    const { w, got } = await openCompose(withDraft(x => x), {
      compose: { serve: false },
      before: s => { s.$pageContext.whenServing = async ms => { expect(ms).toBe(15000); return false } }
    })
    await click(w, 'open-compose')
    expect(got.insert).toEqual([])
    expect(card(w, 'draft').text()).toContain('Could not open compose. The text is still here.')
    expect(card(w, 'draft').find('pre').text()).toBe(draft.body)
    expect(chat.items.find(i => i.kind === 'proposal').state).toBe('open')
  })

  it('compose that loads with the real whenServing but never serves: the timeout note', async () => {
    COMPOSE_WAIT.ms = 30
    const { w, got } = await openCompose(withDraft(x => x), { compose: { serve: false } })
    await click(w, 'open-compose')
    await new Promise(r => setTimeout(r, 60))
    await flushPromises()
    COMPOSE_WAIT.ms = 15000
    expect(got.insert).toEqual([])
    expect(card(w, 'draft').text()).toContain('Could not open compose. The text is still here.')
  })

  it('compose never serves, whenServing stubbed: same note', async () => {
    const { w, got } = await openCompose(withDraft(x => x), {
      compose: { serve: false },
      before: s => { s.$pageContext.whenServing = async () => false }
    })
    await click(w, 'open-compose')
    expect(got.insert).toEqual([])
    expect(card(w, 'draft').text()).toContain('Could not open compose. The text is still here.')
    expect(card(w, 'draft').find('pre').text()).toBe(draft.body)
    expect(chat.items.find(i => i.kind === 'proposal').state).toBe('open')
  })

  it('a failed navigation shows the same note', async () => {
    const { w } = await openCompose(withDraft(x => x), {
      router: () => { const r = makeRouter(); r.push = () => Promise.reject(new Error('nav failed')); return r }
    })
    await click(w, 'open-compose')
    expect(card(w, 'draft').text()).toContain('Could not open compose.')
  })

  it('never saves a draft or sends', async () => {
    const { w } = await openCompose(withDraft(x => x))
    await click(w, 'open-compose')
    expect(stubs.calls.some(c => c.id === 'compose.saveDraft' || c.id === 'compose.send')).toBe(false)
  })

  it('in compose: Insert and Replace go through the page context, as before', async () => {
    const got = { insert: [], replace: [] }
    const w = await run(() => 'draft-proposal', {
      before: s => {
        s.$pageContext.set('compose', { view: 'compose', draft: { mode: 'reply', subject: draft.subject } })
        s.$pageContext.serve({ insert: t => got.insert.push(t), replace: f => got.replace.push(f) })
      }
    })
    const c = card(w, 'draft')
    expect(buttons(c)).toEqual(['insert', 'replace', 'open-compose'])
    expect(c.text()).toContain('Replace sets From (when it is one of your addresses), To, Cc')
    expect(c.find('dl').text()).toContain(`To${draft.to.join(', ')}`)
    await click(w, 'insert')
    expect(got.insert).toEqual([draft.body])
    expect(card(w, 'draft').text()).toContain('Inserted into compose.')
    await click(w, 'replace')
    expect(got.replace).toEqual([{ from: draft.from, ...recipients(draft), subject: draft.subject, body: draft.body }])
    expect(card(w, 'draft').text()).toContain('Replaced in compose.')
  })

  it('in compose without an editor: says compose is not open', async () => {
    const w = await run(() => 'draft-proposal', { before: s => s.$pageContext.set('compose', { view: 'compose' }) })
    await click(w, 'insert')
    expect(card(w, 'draft').text()).toContain('Compose is not open.')
  })
})

describe('moves card', () => {
  it('lists each move with subject, sender, a folder select and a checkbox', async () => {
    const w = await run('moves-proposal')
    const c = card(w, 'moves')
    const rows = c.findAll('li[data-ref]')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('[data-widget="bm-checkbox"]').text()).toBe('Invoice 2026-117')
    expect(rows[0].find('[data-widget="bm-checkbox"]').attributes('data-checked')).toBe('true')
    expect(rows[0].text()).toContain('Northwind Billing')
    expect(rows[0].text()).toContain('Invoice from Northwind')
    const sel = rows[0].find('[data-widget="bm-select"]')
    expect(sel.attributes('data-value')).toBe('Receipts')
    expect(sel.findAll('[data-option]').map(o => o.attributes('data-option'))).toEqual(['Receipts', 'Archive'])
    expect(c.text()).toContain('Nothing moves until you click Accept.')
    expect(c.text()).toContain('2 of 2 checked')
  })

  it('Accept sends one move per target folder, then emits movesAccepted', async () => {
    const actions = []
    const accepted = []
    const w = await run('moves-proposal', {
      api: { 'mail.actions': body => { actions.push(body); return { count: body.uids.length, next: null, previous: null } } },
      before: s => s.$pageContext.on('movesAccepted', d => accepted.push(d))
    })
    const selects = w.findAllComponents({ name: 'BmSelect' }).filter(s => s.classes('ai-moves__target'))
    selects[1].vm.$emit('update:modelValue', 'Archive')
    await flushPromises()
    await click(w, 'accept')
    expect(actions).toEqual([
      expect.objectContaining({ folder: 'INBOX', uids: [1], action: 'move', target: 'Receipts' }),
      expect.objectContaining({ folder: 'INBOX', uids: [6], action: 'move', target: 'Archive' })
    ])
    expect(accepted).toEqual([{ moves: [{ folder: 'INBOX', uid: 1, target: 'Receipts' }, { folder: 'INBOX', uid: 6, target: 'Archive' }] }])
    expect(card(w, 'moves').text()).toContain('Moved 2 messages.')
    expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'success' })
    expect(card(w, 'moves').find('[data-action="accept"]').attributes('data-disabled')).toBe('')
  })

  it('an unchecked row stays; one request for a shared target', async () => {
    const actions = []
    const w = await run('moves-proposal', { api: { 'mail.actions': body => { actions.push(body); return { count: 1, next: null, previous: null } } } })
    await click(w, 'accept')
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({ uids: [1, 6], target: 'Receipts' })

    chat.reset()
    actions.length = 0
    const w2 = await run('moves-proposal', { api: { 'mail.actions': body => { actions.push(body); return { count: 1, next: null, previous: null } } } })
    w2.findAllComponents({ name: 'BmCheckbox' })[0].vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(card(w2, 'moves').text()).toContain('1 of 2 checked')
    await click(w2, 'accept')
    expect(actions).toEqual([expect.objectContaining({ uids: [6] })])
  })

  it('checks the folder uidValidity first and skips rows whose ref is stale', async () => {
    const actions = []
    const accepted = []
    const stream = events('moves-proposal').map(e => {
      if (e.event !== 'proposal') return e
      const moves = e.data.proposal.moves.map((m, i) => (i === 1 ? { ...m, folder: 'Old', uidValidity: 7, ref: 'Old/7/6' } : m))
      return { ...e, data: { proposal: { ...e.data.proposal, moves } } }
    })
    const w = await run('moves-proposal', {
      api: {
        'ai.chat': () => stream,
        'mail.list': q => ({ folder: q.folder, uidValidity: q.folder === 'Old' ? 8 : 1762000001, total: 0, page: 1, size: q.size, threaded: false, messages: [] }),
        'mail.actions': body => { actions.push(body); return { count: 1, next: null, previous: null } }
      },
      before: s => s.$pageContext.on('movesAccepted', d => accepted.push(d))
    })
    await click(w, 'accept')
    expect(chatCalls(stubs, 'mail.list').map(c => c.args[0].folder)).toEqual(['INBOX', 'Old'])
    expect(actions).toEqual([expect.objectContaining({ folder: 'INBOX', uids: [1], target: 'Receipts' })])
    expect(accepted).toEqual([{ moves: [{ folder: 'INBOX', uid: 1, target: 'Receipts' }] }])
    const c = card(w, 'moves')
    expect(c.find('li[data-ref="Old/7/6"]').attributes('data-gone')).toBe('true')
    expect(c.find('li[data-ref="Old/7/6"]').text()).toContain('Skipped: this message is no longer there.')
    expect(c.text()).toContain('Moved 1 messages. Skipped 1 messages: their folder changed')
    expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'error' })
  })

  it('a failed move says so and keeps the card open', async () => {
    const w = await run('moves-proposal', { api: { 'mail.actions': () => { throw apiError('NOT_FOUND', 'No such folder.') } } })
    await click(w, 'accept')
    expect(card(w, 'moves').text()).toContain('Some moves failed: No such folder.')
    expect(card(w, 'moves').find('[data-action="accept"]').attributes('data-disabled')).toBeUndefined()
    expect(stubs.toasts.at(-1)).toMatchObject({ kind: 'error' })
  })
})

describe('job card', () => {
  it('shows what Start will do; Start runs start_job with progress; Cancel', async () => {
    const w = await run(body => (body.action === 'start_job' ? 'job-run' : 'job-estimate'))
    const est = proposalOf('job-estimate')
    expect(est).toMatchObject({ kind: 'job', scope: 'folder', detail: 'brief' })
    expect(est.estCost).toBeGreaterThan(0)
    expect(est.estCost).toBeLessThan(1)
    const en = n => n.toLocaleString('en-US')
    const c = card(w, 'job')
    expect(c.text()).toContain(`Folder ${est.filter.folder}`)
    expect(c.text()).toContain('Brief summary')
    // Written out here, not with the pane's formatters: the card must say
    // exactly what Start does, in these words and numbers.
    expect(c.text()).toContain(`Start reads ${en(est.messages)} messages in ${en(est.batches)} batches with ${est.model}: ` +
      `about ${en(est.estPromptTokens)} tokens, $${est.estCost.toFixed(4)}. Nothing runs until you click Start.`)
    expect(buttons(c)).toEqual(['start-job', 'cancel-job'])
    expect(chatCalls(stubs)).toHaveLength(1)
    await click(w, 'start-job')
    expect(chatCalls(stubs)[1].args[0]).toMatchObject({ action: 'start_job', jobId: est.id })
    const last = events('job-run').filter(e => e.event === 'tool' && e.data.progress).at(-1).data.progress
    const after = card(w, 'job')
    expect(after.find('[data-part="progress"]').text()).toContain(`Read ${last.done} of ${last.total} messages.`)
    expect(after.find('[data-widget="bm-progress"]').attributes('data-value')).toBe(String(Math.round((last.done / last.total) * 100)))
    expect(after.text()).toContain('Done.')
    expect(buttons(after)).toEqual([])
    expect(w.findAll('a.ai-citation').length).toBeGreaterThanOrEqual(3)
  })

  it('Cancel never runs the job', async () => {
    const w = await run('job-estimate')
    await click(w, 'cancel-job')
    expect(card(w, 'job').text()).toContain('Cancelled.')
    expect(buttons(card(w, 'job'))).toEqual([])
    expect(chatCalls(stubs)).toHaveLength(1)
  })
})
