import { describe, it, expect } from 'vitest'
import { callTool, toolContext } from './helpers.js'

import memoryRead from '../../../server/lib/tools/act/memory-read.js'
import memoryWrite from '../../../server/lib/tools/act/memory-write.js'
import { applyMemoryOp } from '../../../server/lib/tools/act/memory.js'
import { findMemorySecret } from '../../../server/lib/tools/act/secrets.js'

const write = (ctx, args) => callTool(ctx, memoryWrite, args)

describe('memory_read', () => {
  it('reads the user file and a contact file', async () => {
    const { ctx } = await toolContext({ ai: { files: { 'memory.md': '## Style\nShort.\n', 'contacts/ann@example.com.md': 'Ann is the CFO.\n' } } })
    const user = await callTool(ctx, memoryRead, { scope: 'user' })
    expect(user).toMatchObject({ scope: 'user', key: null, text: '## Style\nShort.\n', max: 32768 })
    const ann = await callTool(ctx, memoryRead, { scope: 'address', key: 'Ann@Example.com ' })
    expect(ann).toMatchObject({ scope: 'address', key: 'ann@example.com', text: 'Ann is the CFO.\n', max: 8192 })
    const none = await callTool(ctx, memoryRead, { scope: 'domain', key: 'example.org' })
    expect(none.text).toBe('')
  })

  it('needs a key for address and domain', async () => {
    const { ctx } = await toolContext()
    await expect(callTool(ctx, memoryRead, { scope: 'address' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
    await expect(callTool(ctx, memoryRead, { scope: 'address', key: 'not an address' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'key' })
  })
})

describe('memory_write', () => {
  it('appends, replaces and removes sections and emits memory events', async () => {
    const { ctx, events } = await toolContext({ ai: { files: { 'memory.md': '# Notes\n\nIntro line.\n\n## Writing style\nShort and friendly.\n\n## People\nAnn: CFO.\n' } } })
    let r = await write(ctx, { scope: 'user', op: 'append', section: 'writing style', text: 'Sign off with "Best".' })
    expect(r.text).toBe('# Notes\n\nIntro line.\n\n## Writing style\nShort and friendly.\nSign off with "Best".\n\n## People\nAnn: CFO.\n')
    r = await write(ctx, { scope: 'user', op: 'append', section: 'Projects', text: 'Boomail phase 4.' })
    expect(r.text.endsWith('## People\nAnn: CFO.\n\n## Projects\nBoomail phase 4.\n')).toBe(true)
    r = await write(ctx, { scope: 'user', op: 'replace_section', section: '## People', text: 'Ann: CFO.\nBob: lawyer.' })
    expect(r.text).toContain('## People\nAnn: CFO.\nBob: lawyer.\n\n## Projects')
    r = await write(ctx, { scope: 'user', op: 'remove_section', section: 'Writing style' })
    expect(r.text).toBe('# Notes\n\nIntro line.\n\n## People\nAnn: CFO.\nBob: lawyer.\n\n## Projects\nBoomail phase 4.\n')
    expect(r.size).toBe(new TextEncoder().encode(r.text).length)
    expect((await ctx.aiStore.read('user')).text).toBe(r.text)
    expect(events.map(e => e.event)).toEqual(['memory', 'memory', 'memory', 'memory'])
    expect(events[2].data).toEqual({ scope: 'user', key: null, op: 'replace_section', section: 'People' })
  })

  it('writes contact and domain files with a lowercase key', async () => {
    const { ctx, events } = await toolContext()
    const r = await write(ctx, { scope: 'address', key: 'Bob@X.example', op: 'replace_section', section: 'Role', text: 'Lawyer, prefers German.' })
    expect(r).toMatchObject({ scope: 'address', key: 'bob@x.example', text: '## Role\nLawyer, prefers German.\n', max: 8192 })
    expect(events[0].data).toEqual({ scope: 'address', key: 'bob@x.example', op: 'replace_section', section: 'Role' })
    const d = await write(ctx, { scope: 'domain', key: 'x.example', op: 'append', section: 'About', text: 'Law firm.' })
    expect(d.key).toBe('x.example')
  })

  it('refuses a missing section on remove, empty text and headings in text', async () => {
    const { ctx, events } = await toolContext()
    await expect(write(ctx, { scope: 'user', op: 'remove_section', section: 'Nope' })).rejects.toMatchObject({ code: 'NOT_FOUND', field: 'section' })
    await expect(write(ctx, { scope: 'user', op: 'append', section: 'A', text: '  ' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'text' })
    await expect(write(ctx, { scope: 'user', op: 'append', section: 'A', text: 'x\n## B\ny' })).rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'text' })
    expect(events).toEqual([])
  })

  it('refuses text over the cap with a clear error', async () => {
    const { ctx } = await toolContext({ ai: { files: { 'contacts/ann@example.com.md': '## Notes\n' + 'x'.repeat(8000) + '\n' } } })
    await expect(write(ctx, { scope: 'address', key: 'ann@example.com', op: 'append', section: 'More', text: 'y'.repeat(400) }))
      .rejects.toMatchObject({ code: 'TOO_LARGE', field: 'text', message: expect.stringMatching(/remove a section/) })
  })

  it.each([
    ['my password is hunter2'],
    ['Passwort: geheim123'],
    ['The login code is 482913'],
    ['2FA 123456'],
    ['Card 4111 1111 1111 1111 exp 12/29'],
    ['IBAN DE89 3704 0044 0532 0130 00'],
    ['account number 12345678'],
    ['Key sk-or-v1-0123456789abcdef0123456789abcdef'],
    ['AWS AKIAIOSFODNN7EXAMPLE'],
    ['token: ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789'],
    ['-----BEGIN RSA PRIVATE KEY-----']
  ])('refuses a secret: %s', async text => {
    const { ctx, events } = await toolContext()
    await expect(write(ctx, { scope: 'user', op: 'append', section: 'Notes', text }))
      .rejects.toMatchObject({ code: 'BAD_REQUEST', field: 'text', message: expect.stringMatching(/^Refused: the text looks like/) })
    expect((await ctx.aiStore.read('user')).text).toBe('')
    expect(events).toEqual([])
  })

  it('refuses a secret in the section title too', async () => {
    const { ctx } = await toolContext()
    await expect(write(ctx, { scope: 'user', op: 'append', section: 'password is hunter2', text: 'ok' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it.each([
    'Prefers short replies, signed "Jo".',
    'Ann Lee is the CFO at Northwind; invoices due on 2026-12-01 at 10:00.',
    'Call Bob at the office on Mondays. Order 2026-118 was 120.00 EUR.',
    'Uses passkeys, never asks for a password reset.',
    'Weekly report goes to team@example.com.'
  ])('keeps normal notes: %s', text => {
    expect(findMemorySecret(text)).toBe(null)
  })
})

describe('applyMemoryOp', () => {
  it('starts a file and leaves ### headings in a section alone', () => {
    const a = applyMemoryOp('', { op: 'append', section: 'Tasks', text: '### Weekly\nReport on Friday.' })
    expect(a).toBe('## Tasks\n### Weekly\nReport on Friday.\n')
    const b = applyMemoryOp(a, { op: 'append', section: 'Tasks', text: 'Pay rent.' })
    expect(b).toBe('## Tasks\n### Weekly\nReport on Friday.\nPay rent.\n')
  })
})
