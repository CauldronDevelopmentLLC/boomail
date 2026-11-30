// Regression tests for regex denial of service in the act tools: memory
// sections, secret checks, job lines and header parsing stay linear on 1 MB.

import { describe, it, expect } from 'vitest'
import { applyMemoryOp, memorySections } from '../../../server/lib/tools/act/memory.js'
import { findMemorySecret } from '../../../server/lib/tools/act/secrets.js'
import { parseSummarizeJobLines } from '../../../server/lib/tools/act/summarize-job.js'
import { actBareAddress, actMessageIds, actReadHeaders } from '../../../server/lib/tools/act/common.js'

const MB = 1 << 20
const LIMIT_MS = 2000
const r = (s, n = MB) => s.repeat(Math.ceil(n / s.length)).slice(0, n)

async function fast(fn) {
  const t = performance.now()
  await fn()
  expect(performance.now() - t).toBeLessThan(LIMIT_MS)
}

describe('linear on 1 MB', () => {
  it('memory headings', async () => {
    await fast(() => memorySections(['## a' + r(' #') + 'b']))
    await fast(() => memorySections([r('#') + ' x', '##' + r(' ') + 'x']))
    await fast(() => applyMemoryOp('## A\n' + r('x \n'), { op: 'append', section: 'A', text: 'y' }))
  })

  it.each([
    ['blanks after keywords', r('token ') + r(' ')],
    ['password words', r('password ')],
    ['digits and spaces', r('1 ')],
    ['account words', r('account 1 ')],
    ['long token', r('aB3_')],
    ['ibans', r('DE89 ')],
    ['codes', r('code is ')]
  ])('secret check: %s', async (_, text) => {
    await fast(() => findMemorySecret(text))
  })

  it('job lines', async () => {
    await fast(() => parseSummarizeJobLines(r(' ') + 'x', ['A/1/1']))
    await fast(() => parseSummarizeJobLines(r('- ') + '[[A/1/1]]' + r(' ') + 'x', ['A/1/1']))
    await fast(() => parseSummarizeJobLines(r('[[A/1/1]] \n'), ['A/1/1']))
  })

  it('addresses and message ids', async () => {
    await fast(() => actMessageIds(r('<a ')))
    await fast(() => actBareAddress(r('a@')))
    await fast(() => actBareAddress(r('<a@')))
  })

  it('a header block that ends in many newlines', async () => {
    const raw = 'Subject: x\r\n' + r('\r\n')
    const store = { fetchHeaders: async () => ({ uidValidity: 1, headers: [{ uid: 1, raw }] }) }
    await fast(() => actReadHeaders(store, 'INBOX/1/1'))
  })
})
