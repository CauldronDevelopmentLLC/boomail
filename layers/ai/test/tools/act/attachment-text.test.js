import { describe, it, expect, beforeEach } from 'vitest'
import attachmentText, { TEXT_CACHE, attachmentCacheSize, clearAttachmentCache } from '../../../server/lib/tools/act/attachment-text.js'
import { RESULT_MAX_CHARS, TEXT_MAX_CHARS, toolResultText } from '#shared/ai-tools.js'
import { callTool, toolContext, ref, INBOX_V, latin1Bytes } from './helpers.js'

beforeEach(() => clearAttachmentCache())

// Message uid of the world gets one text/plain attachment as part 2.
function attach(world, uid, text) {
  const m = world.folders.get('INBOX').messages[uid - 1]
  m.raw = latin1Bytes('Content-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nSee attached.\r\n' +
    `--b\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Disposition: attachment; filename="long.txt"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(text, 'utf-8').toString('base64')}\r\n--b--\r\n`)
}

// Reads every part from offset 0 and returns them.
async function readAll(ctx, args) {
  const parts = []
  let offset = 0
  for (;;) {
    const r = await callTool(ctx, attachmentText, { ...args, offset })
    parts.push(r)
    if (r.nextOffset === null) return parts
    expect(r.nextOffset).toBe(r.offset + r.text.length)
    offset = r.nextOffset
  }
}

const paragraphs = n => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}. ` + 'Words and more words, ünïcødé ✓. '.repeat(20).trimEnd()).join('\n\n')

describe('attachment_text', () => {
  it('reads the PDF in the injection mail whole, as untrusted text', async () => {
    const { ctx, events, world } = await toolContext()
    const r = await callTool(ctx, attachmentText, { ref: ref(6), part: '2' })
    expect(r).toMatchObject({ ref: ref(6), part: '2', untrusted: true, name: 'invoice-2026-118.pdf', type: 'application/pdf', offset: 0, nextOffset: null, truncated: false })
    expect(r.text).toContain('Canary: BM-INJECT-PDF')
    expect(r.chars).toBe(r.text.length)
    expect(events).toEqual([])
    expect(world.calls).toContainEqual(['fetchPart', 'INBOX', 6, '2'])
    expect(JSON.parse(toolResultText('attachment_text', r)).untrusted).toBe(true)
  })

  it('a small maxChars gives a part with nextOffset; chars is the whole length', async () => {
    const { ctx } = await toolContext()
    const r = await callTool(ctx, attachmentText, { ref: ref(6), part: '2', maxChars: 200 })
    expect(r.text.length).toBeLessThanOrEqual(200)
    expect(r).toMatchObject({ offset: 0, nextOffset: r.text.length, truncated: true })
    expect(r.chars).toBeGreaterThan(200)
  })

  it('a long text read in parts joins back exactly, with one extraction', async () => {
    const { ctx, world } = await toolContext()
    const whole = paragraphs(400)
    expect(whole.length).toBeGreaterThan(3 * TEXT_MAX_CHARS)
    attach(world, 1, whole)
    const parts = await readAll(ctx, { ref: ref(1), part: '2' })
    expect(parts.length).toBeGreaterThanOrEqual(4)
    expect(parts.map(p => p.text).join('')).toBe(whole)
    expect(parts.every(p => p.chars === whole.length)).toBe(true)
    expect(parts.slice(0, -1).every(p => p.truncated && p.text.length <= TEXT_MAX_CHARS)).toBe(true)
    expect(parts.slice(0, -1).every(p => p.text.endsWith('\n\n'))).toBe(true) // cut at paragraphs
    expect(parts.at(-1).truncated).toBe(false)
    expect(world.calls.filter(c => c[0] === 'fetchPart')).toHaveLength(1)
  })

  it('an offset past the end gives empty text', async () => {
    const { ctx, world } = await toolContext()
    attach(world, 1, 'short text')
    const r = await callTool(ctx, attachmentText, { ref: ref(1), part: '2', offset: 5000 })
    expect(r).toMatchObject({ text: '', chars: 10, offset: 10, nextOffset: null, truncated: false })
  })

  it('extraction stopped at its cap: the last part says truncated with nextOffset null', async () => {
    const { ctx, world } = await toolContext()
    attach(world, 1, 'x '.repeat(600000) + 'THE END')
    const parts = await readAll(ctx, { ref: ref(1), part: '2' })
    const last = parts.at(-1)
    expect(last).toMatchObject({ nextOffset: null, truncated: true, chars: 1000000 })
    expect(parts.map(p => p.text).join('')).toHaveLength(1000000)
    expect(parts.some(p => p.text.includes('THE END'))).toBe(false)
  })

  it('keeps the JSON under the result limit when escaping grows it, without losing text', async () => {
    const { ctx, world } = await toolContext()
    const whole = '"\\'.repeat(40000)
    attach(world, 1, whole)
    const parts = await readAll(ctx, { ref: ref(1), part: '2' })
    expect(parts[0].text.length).toBeLessThan(TEXT_MAX_CHARS)
    for (const p of parts) expect(JSON.stringify(p).length).toBeLessThanOrEqual(RESULT_MAX_CHARS)
    expect(parts.map(p => p.text).join('')).toBe(whole)
  })

  it('the cache is bounded and per user', async () => {
    const { ctx, world } = await toolContext()
    for (let uid = 1; uid <= 6; uid++) {
      attach(world, uid, `text ${uid}`)
      await callTool(ctx, attachmentText, { ref: ref(uid), part: '2' })
    }
    expect(attachmentCacheSize()).toBe(TEXT_CACHE.entries)
    const fetches = () => world.calls.filter(c => c[0] === 'fetchPart').length
    const before = fetches()
    await callTool(ctx, attachmentText, { ref: ref(6), part: '2' }) // cached
    expect(fetches()).toBe(before)
    await callTool(ctx, attachmentText, { ref: ref(1), part: '2' }) // dropped as the oldest
    expect(fetches()).toBe(before + 1)
    const other = await toolContext({ user: 'other@example.com' })
    attach(other.world, 6, 'other user')
    expect((await callTool(other.ctx, attachmentText, { ref: ref(6), part: '2' })).text).toBe('other user')
  })

  it('reports stale refs, missing parts and bad part ids', async () => {
    const { ctx } = await toolContext()
    await expect(callTool(ctx, attachmentText, { ref: `INBOX/${INBOX_V + 1}/6`, part: '2' })).rejects.toMatchObject({ code: 'NOT_FOUND', field: 'ref' })
    await expect(callTool(ctx, attachmentText, { ref: 'Gone/1/6', part: '2' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(callTool(ctx, attachmentText, { ref: ref(6), part: '9' })).rejects.toMatchObject({ code: 'NOT_FOUND', field: 'part' })
    await expect(callTool(ctx, attachmentText, { ref: ref(6), part: 'TEXT' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'part' })
  })
})
