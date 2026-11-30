// Regression tests for regex denial of service: every text pass must stay
// linear on 1 MB of hostile input. A quadratic pattern takes minutes here.

import { describe, it, expect } from 'vitest'
import { attachmentHtmlText, attachmentTidyText, attachmentWordXmlText, extractAttachmentText } from '../../server/lib/attachment-text.js'

const MB = 1 << 20
const LIMIT_MS = 2000
const r = (s, n = MB) => s.repeat(Math.ceil(n / s.length)).slice(0, n)

function fast(fn) {
  const t = performance.now()
  fn()
  const ms = performance.now() - t
  expect(ms).toBeLessThan(LIMIT_MS)
}

const INPUTS = {
  'unclosed comments': r('<!--'),
  'tags without >': r('<a'),
  'one long tag name': '<' + r('a'),
  'long attributes without >': '<a ' + r('b=c '),
  'unclosed quotes': r('<a b="'),
  'unclosed style': r('<p style="display:'),
  'spaces without newline': r(' ') + 'x',
  'spaces then tab': r(' ') + 'x\t',
  'newlines then text': r('\n') + 'x',
  'blank lines': r(' \n'),
  'entities': r('&#x1F600;&amp'),
  'closing tags': r('</a>'),
  'hidden nesting': r('<div hidden>')
}

describe('linear text passes on 1 MB', () => {
  for (const [name, input] of Object.entries(INPUTS)) {
    it(`html: ${name}`, () => fast(() => attachmentHtmlText(input)))
    it(`word xml: ${name}`, () => fast(() => attachmentWordXmlText(input.replaceAll('<a', '<w:t').replaceAll('<p', '<w:p'))))
    it(`tidy: ${name}`, () => fast(() => attachmentTidyText(input)))
  }

  it('word xml: one long prefixed name and tabs after spaces', () => {
    fast(() => attachmentWordXmlText('<w:' + r('a')))
    fast(() => attachmentWordXmlText('<w:p><w:r><w:t>' + r(' ') + 'x</w:t><w:tab/></w:r></w:p>'))
  })

  it('a whole 1 MB HTML attachment', async () => {
    const t = performance.now()
    await extractAttachmentText(new TextEncoder().encode(r('<p style="x">a <!-- b <a ')), { type: 'text/html' })
    expect(performance.now() - t).toBeLessThan(LIMIT_MS)
  })
})
