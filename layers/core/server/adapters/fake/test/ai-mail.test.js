// Phase 4 (4.F): the fake's search criteria and fetchHeaders on the
// ai@example.com fixture mail the AI tools read, and the fixtures themselves.

import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import * as s from '#shared/schema.js'
import { MAIL_STORE } from '#shared/adapters.js'
import { createFakeWorld, createMailStore } from '../index.js'

const ATT = 'test/fixtures/mail/ai@example.com/_attachments/'
const text = b => new TextDecoder().decode(b)

let store
beforeEach(async () => {
  store = await createMailStore({ user: 'ai@example.com', password: 'ai', config: { world: createFakeWorld() } })
})

const find = async (folder, opts) => (await store.search(folder, { q: '', where: 'all', ...opts })).uids

describe('ai@example.com uidValidity', () => {
  it('is pinned by config.json, one per folder in list order', async () => {
    const uv = async f => (await store.status(f)).uidValidity
    expect(await uv('INBOX')).toBe(1762000001)
    expect(await uv('INBOX.Sent')).toBe(1762000003)
    expect(await uv('Lists')).toBe(1762000007)
    expect(await uv('Projects')).toBe(1762000008)
  })

  it('gives a re-created folder a new value', async () => {
    await store.deleteFolder('Projects')
    await store.createFolder('Projects')
    expect((await store.status('Projects')).uidValidity).toBeGreaterThan(1762000008)
  })
})

describe('ai@example.com fixture mail', () => {
  it('keeps the injection uids and adds the tools mail after them', async () => {
    const r = await store.listMessages('INBOX', { sort: 'arrival', dir: 'asc', page: 1, size: 50, thread: false })
    expect(r.messages.map(m => m.uid)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    expect(r.messages.filter(m => m.attachment).map(m => m.uid)).toEqual([5, 6, 7, 13])
    const totals = Object.fromEntries((await store.listFolders({})).folders.map(f => [f.path, f.total]))
    expect(totals).toMatchObject({ 'INBOX.Sent': 6, Projects: 1, Lists: 3, Spam: 1, Receipts: 1 })
  })

  it('links threads across INBOX, Sent and Projects by References', async () => {
    const refs = id => ({ header: { name: 'References', value: id } })
    expect(await find('INBOX', refs('<offsite-1@acme-corp.example>'))).toEqual([13, 9])
    expect(await find('INBOX.Sent', { header: { name: 'In-Reply-To', value: 'offsite-1@acme-corp.example' } })).toEqual([3])
    expect(await find('INBOX', refs('kitchen-1@example.com'))).toEqual([7])
    expect(await find('INBOX.Sent', refs('kitchen-1@example.com'))).toEqual([2])
    expect(await find('Projects', { header: { name: 'In-Reply-To', value: 'kitchen-1@example.com' } })).toEqual([1])
    expect(await find('Lists', refs('seed-1@fieldhouse.example'))).toEqual([2])
    expect(await find('INBOX', refs('seed-1@fieldhouse.example'))).toEqual([12])
    expect(await find('INBOX.Sent', { header: { name: 'In-Reply-To', value: 'inv-117@northwind.example' } })).toEqual([5])
  })

  it('searches by the sender\'s day, flags and headers', async () => {
    // 007 is dated Sat, 21 Nov 2026 16:20 -0800: still the 21st for SENTSINCE.
    expect(await find('INBOX', { since: '2026-11-22' })).toEqual([13, 12, 11, 10, 9, 8])
    expect(await find('INBOX', { since: '2026-11-21', before: '2026-11-22' })).toEqual([7, 6])
    expect(await find('INBOX', { flagged: true })).toEqual([13])
    expect(await find('INBOX', { unseen: false })).toEqual([10, 8, 1])
    expect(await find('INBOX', { header: { name: 'List-Id', value: 'garden-club' } })).toEqual([12])
    expect(await find('INBOX', { header: { name: 'Delivered-To', value: 'shop@ai.example.com' } })).toEqual([10])
    expect(await find('INBOX', { header: { name: 'Reply-To', value: '' } })).toEqual([12, 11, 4])
    expect(await find('INBOX', { q: 'offsite', where: 'subject', unseen: true })).toEqual([13, 9])
    expect(await store.search('INBOX', { q: '', where: 'all', unseen: true, countOnly: true })).toEqual({ uidValidity: 1762000001, uids: [], count: 10 })
  })

  it('refuses bad criteria', async () => {
    await expect(store.search('INBOX', { since: '22 Nov 2026' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(store.search('INBOX', { header: { name: 'Bad Name', value: 'x' } })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('returns raw header blocks with CRLF, folding and both Authentication-Results', async () => {
    const r = await store.fetchHeaders('INBOX', [11, 7])
    expect(s.check(MAIL_STORE.methods.fetchHeaders.returns, r).errors).toEqual([])
    const [phish, quote] = r.headers
    expect(phish.uid).toBe(11)
    expect(phish.raw.endsWith('\r\n\r\n')).toBe(true)
    const ar = phish.raw.match(/^Authentication-Results: [^;]+/gm)
    expect(ar).toEqual(['Authentication-Results: mail.boomail.test', 'Authentication-Results: mx.example.com'])
    expect(phish.raw).toMatch(/^Reply-To: helpdesk\.reset@gmail-support\.example\r$/m)
    expect(phish.raw).toContain('\r\n\tdmarc=fail')
    expect(phish.raw).not.toContain('<html>')
    expect(quote.raw).toContain('References: <kitchen-1@example.com> <kitchen-2@lopezbuild.example>\r\n <kitchen-3@example.com>')
    expect(quote.raw).not.toContain('revised-quote.docx')
  })

  it('carries the generated PDF and DOCX as part 2', async () => {
    const part = async uid => {
      const p = await store.fetchPart('INBOX', uid, '2')
      return { headers: text(p.headers), body: Buffer.from(text(p.body), 'base64') }
    }
    const pdf = await part(13)
    expect(pdf.headers).toContain('application/pdf; name="venue-contract.pdf"')
    expect(pdf.body.equals(readFileSync(ATT + 'venue-contract.pdf'))).toBe(true)
    expect(pdf.body.toString('latin1')).toContain('(Total: 9,840.00 EUR. Deposit: 1,500.00 EUR due by 2026-12-04.) Tj')

    const docx = await part(7)
    expect(docx.headers).toContain('wordprocessingml.document; name="revised-quote.docx"')
    expect(docx.body.equals(readFileSync(ATT + 'revised-quote.docx'))).toBe(true)
    // Walk the local file headers to word/document.xml (deflated).
    let head = 0
    const nameAt = h => docx.body.toString('utf8', h + 30, h + 30 + docx.body.readUInt16LE(h + 26))
    while (docx.body.readUInt32LE(head) === 0x04034b50 && nameAt(head) !== 'word/document.xml') {
      head += 30 + docx.body.readUInt16LE(head + 26) + docx.body.readUInt32LE(head + 18)
    }
    expect(nameAt(head)).toBe('word/document.xml')
    expect(docx.body.readUInt16LE(head + 8)).toBe(8)
    const start = head + 30 + 'word/document.xml'.length
    const xml = inflateRawSync(docx.body.subarray(start, start + docx.body.readUInt32LE(head + 18))).toString('utf8')
    expect(xml).toContain('Revised quote Q-2026-044')
    expect(xml).toContain('oak cab</w:t></w:r><w:r><w:t xml:space="preserve">inets')
    expect(xml).toContain('18,450.00')
  })
})
