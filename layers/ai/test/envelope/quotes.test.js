import { describe, it, expect } from 'vitest'
import { trimQuotesAndSignature, QUOTE_MARKER, SIGNATURE_MARKER } from '../../server/lib/envelope/quotes.js'

const trim = lines => trimQuotesAndSignature(lines.join('\n'))

describe('trimQuotesAndSignature', () => {
  it('cuts a bottom quote with its attribution', () => {
    const r = trim(['Sounds good.', '', 'On Mon, 2 Nov 2026, Ann <ann@example.com> wrote:', '> Shall we meet?', '> At 10?'])
    expect(r).toEqual({ text: `Sounds good.\n\n${QUOTE_MARKER}`, quotedCut: true, signatureCut: false })
  })

  it('cuts a two-line attribution', () => {
    const r = trim(['Yes.', '', 'On Mon, 2 Nov 2026 at 10:00, Ann Example <ann@example.com>', 'wrote:', '', '> Shall we?'])
    expect(r.text).toBe(`Yes.\n\n${QUOTE_MARKER}`)
  })

  it('keeps inline answers between quotes', () => {
    const r = trim(['Ann wrote:', '> First question?', 'Answer one.', '', '> Second?', '>', '> More.', 'Answer two.'])
    expect(r.text).toBe(`${QUOTE_MARKER}\nAnswer one.\n\n${QUOTE_MARKER}\nAnswer two.`)
  })

  it('cuts a top-posted Outlook reply to the end', () => {
    const r = trim(['Fine by me.', '', 'Jo', '', '________________________________', 'From: Ann <ann@example.com>',
      'Sent: Monday, November 2, 2026 10:00', 'To: Jo', 'Subject: Plan', '', 'Old text'])
    expect(r.text).toBe(`Fine by me.\n\nJo\n\n${QUOTE_MARKER}`)
    expect(r.quotedCut).toBe(true)
    const r2 = trim(['OK', '', '-----Original Message-----', 'From: Ann', 'Old'])
    expect(r2.text).toBe(`OK\n\n${QUOTE_MARKER}`)
  })

  it('keeps a forwarded block and a message that starts with From:', () => {
    const fwd = ['See below.', '', '-------------------------', 'From:    Registrar <b@r.example>', 'Subject: Renewal', 'Date:    10/14/2026', 'To:      dan@example.com', '', 'Expires soon.']
    expect(trim(fwd)).toMatchObject({ quotedCut: false, text: fwd.join('\n') })
    expect(trim(['From: Ann', 'Sent: today', 'To: Jo', 'Old']).quotedCut).toBe(false)
  })

  it('cuts the signature, also before a quote', () => {
    const r = trim(['Thanks!', '-- ', 'Ann', 'ACME', '', 'Ann wrote:', '> Hi'])
    expect(r).toEqual({ text: `Thanks!\n${SIGNATURE_MARKER}\n\n${QUOTE_MARKER}`, quotedCut: true, signatureCut: true })
  })

  it('keeps a long tail after "-- ", which is not a signature', () => {
    const r = trim(['Intro', '-- ', ...Array.from({ length: 25 }, (_, i) => `line ${i}`)])
    expect(r.signatureCut).toBe(false)
    expect(r.text).toContain('line 24')
  })

  it('leaves plain text alone', () => {
    expect(trim(['Just text.', '', 'Second paragraph.'])).toEqual({ text: 'Just text.\n\nSecond paragraph.', quotedCut: false, signatureCut: false })
  })
})
