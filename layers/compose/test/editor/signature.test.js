import { describe, it, expect } from 'vitest'
import {
  signatureChunk, layoutBody, adjustRange, swapSignature, emptyRange,
  createSignatureState, trackEdit, changeSignature, insertSignature
} from '../../utils/signature.js'

describe('signature chunk and layout', () => {
  it('builds the chunk; a "-- " line comes only from the signature text', () => {
    expect(signatureChunk('Joe\nExample\n\n')).toBe('\n\nJoe\nExample')
    expect(signatureChunk('-- \nJoe')).toBe('\n\n-- \nJoe')
    expect(signatureChunk('  \n')).toBe('')
    expect(signatureChunk('')).toBe('')
  })

  it('puts the signature at the end, or above the quote with sigFirst', () => {
    const chunk = '\n\nJoe'
    const end = layoutBody({ quote: '> hi', chunk })
    expect(end.body).toBe('\n\n> hi\n\nJoe')
    expect(end.body.slice(end.range.start, end.range.end)).toBe(chunk)
    const first = layoutBody({ quote: '> hi', chunk, sigFirst: true })
    expect(first.body).toBe('\n\nJoe\n\n> hi')
    expect(first.body.slice(first.range.start, first.range.end)).toBe(chunk)
    const none = layoutBody({ chunk })
    expect(none.body).toBe('\n\nJoe')
    expect(none.range).toEqual({ start: 0, end: 5 })
  })

  it('finds the empty spot when there is no signature', () => {
    expect(emptyRange('\n\n> hi', { hasQuote: true, sigFirst: true })).toEqual({ start: 0, end: 0 })
    expect(emptyRange('\n\n> hi', { hasQuote: true })).toEqual({ start: 6, end: 6 })
  })
})

describe('range tracking', () => {
  const body = 'Hi\n\nJoe\n\n> q'
  const range = { start: 2, end: 7 } // "\n\nJoe"

  it('shifts when the user types before the signature', () => {
    expect(adjustRange(body, 'Hi there' + body.slice(2), range)).toEqual({ range: { start: 8, end: 13 }, touched: false })
  })

  it('shifts when the user adds a newline right before the chunk', () => {
    const next = 'Hi\n' + body.slice(2)
    const r = adjustRange(body, next, range)
    expect(r.touched).toBe(false)
    expect(next.slice(r.range.start, r.range.end)).toBe('\n\nJoe')
  })

  it('stays when the user types after it', () => {
    expect(adjustRange(body, body + '\nmore', range)).toEqual({ range, touched: false })
  })

  it('reports an edit inside it', () => {
    const next = 'Hi\n\nJoey\n\n> q'
    const r = adjustRange(body, next, range)
    expect(r.touched).toBe(true)
    expect(next.slice(r.range.start, r.range.end)).toBe('\n\nJoey')
  })

  it('swaps only an unchanged chunk', () => {
    expect(swapSignature(body, range, '\n\nJoe', '\n\nAnn')).toEqual({ ok: true, body: 'Hi\n\nAnn\n\n> q', range: { start: 2, end: 7 } })
    expect(swapSignature(body, range, '\n\nBob', '\n\nAnn')).toEqual({ ok: false })
  })
})

describe('signature state', () => {
  it('swaps on From change and keeps user text', () => {
    const { body, range } = layoutBody({ quote: '> q', chunk: signatureChunk('Joe') })
    const st = createSignatureState({ body, range, signature: 'Joe' })
    const typed = 'Thanks' + body
    trackEdit(st, body, typed)
    const r = changeSignature(st, typed, 'Ann\nACME')
    expect(r).toEqual({ body: 'Thanks\n\n> q\n\nAnn\nACME', updated: true })
    const r2 = changeSignature(st, r.body, '')
    expect(r2).toEqual({ body: 'Thanks\n\n> q', updated: true })
    const r3 = changeSignature(st, r2.body, 'Joe')
    expect(r3.body).toBe('Thanks\n\n> q\n\nJoe')
  })

  it('inserts above the quote when there was none and sigFirst is on', () => {
    const body = '\n\n> q'
    const st = createSignatureState({ body, range: null, prefs: { sigFirst: true }, hasQuote: true })
    const typed = 'Hi' + body
    trackEdit(st, body, typed)
    expect(changeSignature(st, typed, 'Joe').body).toBe('Hi\n\nJoe\n\n> q')
  })

  it('leaves an edited signature and says so', () => {
    const { body, range } = layoutBody({ chunk: signatureChunk('Joe') })
    const st = createSignatureState({ body, range, signature: 'Joe' })
    const edited = body.replace('Joe', 'Joe (mobile)')
    trackEdit(st, body, edited)
    expect(st.edited).toBe(true)
    expect(changeSignature(st, edited, 'Ann')).toEqual({ body: edited, updated: false })
  })
})

describe('insertSignature (the Add signature button)', () => {
  const quote = 'On Sun, Ann wrote:\n> hi'

  it('replaces the chunk boomail put in', () => {
    const { body, range } = layoutBody({ quote, chunk: signatureChunk('Jo') })
    const st = createSignatureState({ body, range, signature: 'Jo' })
    const r = insertSignature(st, body, 'Joe\nExample')
    expect(r).toEqual({ body: '\n\n' + quote + '\n\nJoe\nExample', added: true })
    expect(r.body.slice(st.range.start, st.range.end)).toBe('\n\nJoe\nExample')
    // Again with the same signature: no second copy.
    expect(insertSignature(st, r.body, 'Joe\nExample').body).toBe(r.body)
  })

  it('adds the signature again where the user removed it, above the quote with sigFirst', () => {
    const { body, range } = layoutBody({ quote, chunk: signatureChunk('Jo'), sigFirst: true })
    const st = createSignatureState({ body, range, signature: 'Jo', prefs: { sigFirst: true } })
    const typed = 'Hi Ann.' + body
    trackEdit(st, body, typed)
    const gone = typed.replace('\n\nJo', '')
    trackEdit(st, typed, gone)
    const r = insertSignature(st, gone, 'Jo')
    expect(r.body).toBe('Hi Ann.\n\nJo\n\n' + quote)
  })

  it('puts it at the end of a body with no signature spot yet (a reopened draft)', () => {
    const st = createSignatureState({ body: 'Draft text', range: null })
    expect(insertSignature(st, 'Draft text', 'Jo').body).toBe('Draft text\n\nJo')
    expect(st.chunk).toBe('\n\nJo')
  })

  it('keeps a signature the user changed and adds below it', () => {
    const { body, range } = layoutBody({ chunk: signatureChunk('Jo') })
    const st = createSignatureState({ body, range, signature: 'Jo' })
    const edited = body + ' (mobile)'
    trackEdit(st, body, edited)
    expect(insertSignature(st, edited, 'Jo').body).toBe('\n\nJo (mobile)\n\nJo')
  })

  it('does nothing for an empty signature', () => {
    const st = createSignatureState({ body: 'x' })
    expect(insertSignature(st, 'x', '  ')).toEqual({ body: 'x', added: false })
  })
})
