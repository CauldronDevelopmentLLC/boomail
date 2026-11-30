import { describe, it, expect, afterAll } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { check } from '#shared/schema.js'
import { chat, CHAT_EVENTS } from '#shared/api/ai.js'
import { STREAM_SOURCES, recordStream, streamShape } from './streams.js'

const FIXTURES = 'test/fixtures/ai/streams'
const OUT = process.env.BM_RECORD_STREAMS
const diffs = []

// The loop sends usage and context right after each model call, then runs
// that call's tools (running, then done or error). B4's recorded streams
// put the tool steps first and sometimes leave out running and context.
// Compare the order of everything else: text, proposal, memory, pause, done.
const core = shape => shape.filter(x => !['usage', 'context', 'tool:running', 'tool:done', 'tool:error'].includes(x))

describe('streams recorded from the fake provider', () => {
  for (const [name, source] of Object.entries(STREAM_SOURCES)) {
    it(name, async () => {
      const { writes, ...rec } = await recordStream(name, source)
      expect(writes).toEqual([])
      expect(check(chat.body, rec.request).ok).toBe(true)
      for (const e of rec.events) expect(check(CHAT_EVENTS[e.event], e.data).ok).toBe(true)
      const fixture = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
      const ours = streamShape(rec.events)
      const theirs = streamShape(fixture.events)
      expect(ours.at(-1)).toBe(theirs.at(-1))
      expect(core(ours)).toEqual(core(theirs))
      // Every finished tool step of the fixture is in ours, in order, with
      // the same name and status (the pause fixture shows only 2 of its 50).
      const ends = evs => evs.filter(e => e.event === 'tool' && e.data.status !== 'running').map(e => `${e.data.name} ${e.data.status}`)
      const ourEnds = ends(rec.events)
      let i = 0
      for (const step of ends(fixture.events)) {
        while (i < ourEnds.length && ourEnds[i] !== step) i++
        expect(i, `${step} missing`).toBeLessThan(ourEnds.length)
        i++
      }
      if (ours.join() !== theirs.join()) diffs.push(`${name}:\n  fixture: ${theirs.join(' ')}\n  loop:    ${ours.join(' ')}`)
      if (OUT) {
        mkdirSync(OUT, { recursive: true })
        // Keep the doc line of a stream already in OUT.
        let doc = rec.doc
        try { doc = JSON.parse(readFileSync(join(OUT, `${name}.json`), 'utf8')).doc || doc } catch { /* new file */ }
        writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ ...rec, doc }, null, 2) + '\n')
      }
    })
  }
  afterAll(() => {
    // Not into the fixtures directory itself.
    if (OUT && diffs.length && !OUT.replace(/\/$/, '').endsWith(FIXTURES)) writeFileSync(join(OUT, 'ORDER-DIFFS.txt'), diffs.join('\n\n') + '\n')
  })
})
