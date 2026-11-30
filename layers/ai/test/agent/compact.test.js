import { describe, it, expect } from 'vitest'
import { check } from '#shared/schema.js'
import { CHAT_EVENTS } from '#shared/api/ai.js'
import { agentCompact, agentExchanges, agentStubToolResults, agentEstimateContext, agentContextEvent, agentWire } from '../../server/lib/agent/compact.js'
import { createAiFakeProvider } from '../../server/lib/providers/fake.js'
import { DIR, UIDV, ref, newChat } from './helpers.js'

const toolCall = (id, name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })
const toolResult = (id, name, args, text) => ({ role: 'tool', tool_call_id: id, content: JSON.stringify({ tool: name, untrusted: true, result: { text } }), meta: { name, args } })

function longChat(n) {
  const chat = newChat()
  for (let i = 1; i <= n; i++) {
    chat.messages.push(
      { role: 'user', content: `Question ${i}` },
      toolCall(`c${i}`, 'read_message', { ref: ref(i) }),
      toolResult(`c${i}`, 'read_message', { ref: ref(i) }, `Body ${i} ${'mail text '.repeat(400)}`),
      { role: 'assistant', content: `Answer ${i} [[${ref(i)}]]` }
    )
  }
  return chat
}

describe('compaction', () => {
  it('splits exchanges at user messages and keeps a leading note with the first', () => {
    const msgs = [
      { role: 'assistant', content: 'note' },
      { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' }
    ]
    expect(agentExchanges(msgs).map(x => x.map(m => m.content))).toEqual([['note', 'a', 'b'], ['c']])
  })

  it('replaces old tool results with one-line stubs', () => {
    const msgs = longChat(2).messages
    const out = agentStubToolResults(msgs)
    const t = out.filter(m => m.role === 'tool').map(m => JSON.parse(m.content))
    expect(t).toEqual([
      { tool: 'read_message', removed: `[read_message ${ref(1)} removed; call it again to re-read]` },
      { tool: 'read_message', removed: `[read_message ${ref(2)} removed; call it again to re-read]` }
    ])
    // Keep the last one.
    const kept = agentStubToolResults(msgs, 1).filter(m => m.role === 'tool')
    expect(kept[1].content).toContain('mail text')
    expect(agentWire(out).some(m => m.meta)).toBe(false)
  })

  it('summarizes all but the last 4 exchanges with the compact model', async () => {
    const chat = longChat(7)
    const provider = createAiFakeProvider({ script: 'compact', dir: DIR, uidValidity: async () => UIDV })
    const r = await agentCompact({ chat, systemChars: 5000, provider, model: 'meta/muse-ember', effort: 'low', limit: 1000000 })
    // The summarizer saw stubs, not mail text, and no tools were offered.
    const req = provider.requests[0]
    expect(req.model).toBe('meta/muse-ember')
    expect(req.tools).toEqual([])
    const sent = req.messages.map(m => m.content).join('\n')
    expect(sent).toContain(`[read_message ${ref(1)} removed; call it again to re-read]`)
    expect(sent).not.toContain('mail text')
    expect(sent).not.toContain('Question 4') // exchange 4 is kept, not summarized
    expect(sent).toContain('Question 3')
    // One note, then the last 4 exchanges whole.
    expect(chat.messages[0]).toMatchObject({ role: 'assistant', meta: { compacted: true } })
    expect(chat.messages[0].content).toContain(`${ref(1)}`)
    expect(chat.messages.filter(m => m.role === 'user').map(m => m.content)).toEqual(['Question 4', 'Question 5', 'Question 6', 'Question 7'])
    expect(chat.messages.filter(m => m.role === 'tool').every(m => m.content.includes('mail text'))).toBe(true)
    expect(r.saved).toBe(r.before - r.after)
    expect(r.saved).toBeGreaterThan(0)
    expect(r.usage).toEqual({ model: 'meta/muse-ember', promptTokens: 40000, completionTokens: 60, cost: 0.00403 })
    expect(check(CHAT_EVENTS.context, r.context).ok).toBe(true)
    expect(chat.context).toEqual(r.context)
    expect(chat.contextAt.used).toBe(r.after)
  })

  it('compacts the compacted chat again, folding the old note in', async () => {
    const chat = longChat(7)
    const provider = () => createAiFakeProvider({ script: 'compact', dir: DIR, uidValidity: async () => UIDV })
    await agentCompact({ chat, systemChars: 0, provider: provider(), model: 'meta/muse-ember', limit: 1000000 })
    chat.messages.push({ role: 'user', content: 'Question 8' }, { role: 'assistant', content: 'Answer 8' })
    const p = provider()
    await agentCompact({ chat, systemChars: 0, provider: p, model: 'meta/muse-ember', limit: 1000000 })
    expect(p.requests[0].messages[1].content).toContain('Earlier summary: Summary of the earlier conversation')
    expect(chat.messages.filter(m => m.meta?.compacted)).toHaveLength(1)
  })

  it('names the ref, part and offset in a stub, so the agent can re-read that part', () => {
    const msgs = [
      toolResult('a', 'read_message', { ref: ref(1), offset: 60000 }, 'x'),
      toolResult('b', 'attachment_text', { ref: ref(6), part: '2', offset: 0 }, 'y')
    ]
    expect(agentStubToolResults(msgs).map(m => JSON.parse(m.content).removed)).toEqual([
      `[read_message ${ref(1)} offset 60000 removed; call it again to re-read]`,
      `[attachment_text ${ref(6)} part 2 removed; call it again to re-read]`
    ])
  })

  it('stubs big tool results in the kept exchanges too, all but the last 4', async () => {
    const chat = longChat(5)
    // Exchange 5 reads four more parts: six tool results in the kept exchanges.
    for (let i = 1; i <= 4; i++) chat.messages.push(toolCall(`m${i}`, 'read_message', { ref: ref(5), offset: i * 60000 }), toolResult(`m${i}`, 'read_message', { ref: ref(5), offset: i * 60000 }, 'part '.repeat(20000)))
    const provider = createAiFakeProvider({ script: 'compact', dir: DIR, uidValidity: async () => UIDV })
    await agentCompact({ chat, systemChars: 0, provider, model: 'meta/muse-ember', limit: 1000000 })
    const tools = chat.messages.filter(m => m.role === 'tool')
    expect(tools).toHaveLength(8) // exchanges 2 to 5 are kept
    expect(tools.filter(m => !m.meta.stub).map(m => m.meta.args.offset)).toEqual([60000, 120000, 180000, 240000])
  })

  it('with 4 exchanges or fewer, only stubs old tool results', async () => {
    const chat = longChat(1)
    for (let i = 2; i <= 6; i++) chat.messages.push(toolCall(`x${i}`, 'read_message', { ref: ref(i) }), toolResult(`x${i}`, 'read_message', { ref: ref(i) }, 'mail text '.repeat(400)))
    const provider = { chat() { throw new Error('no model call') } }
    const r = await agentCompact({ chat, systemChars: 100, provider, model: 'meta/muse-ember', limit: 1000 })
    const tools = chat.messages.filter(m => m.role === 'tool')
    expect(tools.filter(m => m.meta.stub)).toHaveLength(2)
    expect(r.saved).toBeGreaterThan(0)
  })

  it('refuses an empty summary', async () => {
    const chat = longChat(6)
    const provider = createAiFakeProvider({ script: { name: 'empty', doc: 'No text.', calls: [{ chunks: [{ type: 'done', finish: 'stop' }] }] } })
    await expect(agentCompact({ chat, systemChars: 0, provider, model: 'meta/muse-ember', limit: 1000 })).rejects.toMatchObject({ code: 'AI_PROVIDER' })
    expect(chat.messages).toHaveLength(24)
  })

  it('estimates the context from the last report plus what was added', () => {
    const chat = newChat()
    chat.messages.push({ role: 'user', content: 'x'.repeat(400) })
    expect(agentEstimateContext(chat, 0)).toBe(103)
    chat.contextAt = { used: 5000, chars: 0 }
    expect(agentEstimateContext(chat, 0)).toBe(5103)
  })

  it('makes context events within the schema', () => {
    expect(agentContextEvent(2400, 1000000)).toEqual({ used: 2400, limit: 1000000, percent: 0.24 })
    expect(agentContextEvent(5, 0).limit).toBe(1)
    expect(agentContextEvent(10 ** 9, 10).percent).toBe(1000)
  })
})
