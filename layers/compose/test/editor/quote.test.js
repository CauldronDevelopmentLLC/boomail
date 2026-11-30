import { describe, it, expect } from 'vitest'
import {
  replySubject, forwardSubject, replyQuote, forwardText, replyRecipients, parseMailto, citationDate,
  composeFormatAddress, buildComposeMessage, pickFrom, quoteText
} from '../../utils/reply-from-quote.js'
import de from '../../messages.de.js'

const ids = [
  { name: 'Jo Example', email: 'jo@labs.example', replyTo: '', signature: 'Jo Example\nExample Labs LLC', default: true },
  { name: 'Jo Example', email: 'joe@example.com', replyTo: '', signature: 'Joe', default: false },
  { name: 'Jo Example', email: '*@jo.example.com', replyTo: '', signature: 'JC', default: false }
]

const original = {
  from: [{ name: 'Maria Rossi', address: 'maria@example.it' }],
  to: [{ name: '', address: 'quotes@jo.example.com' }, { name: 'Bo', address: 'bo@example.com' }],
  cc: [{ name: '', address: 'joe@example.com' }, { name: 'Cy', address: 'cy@example.com' }],
  replyTo: [],
  xOriginalTo: [],
  deliveredTo: [],
  subject: 'Quote for the spindle mount',
  date: new Date('2026-11-15T18:42:00Z'),
  messageId: '<m1@example.it>',
  inReplyTo: null,
  references: ['<r0@example.it>'],
  text: 'Hi Jo,\n> earlier\nAttached are the drawings.\n',
  attachments: []
}

describe('subjects and citations', () => {
  it('adds Re: and Fwd: once', () => {
    expect(replySubject('Hello')).toBe('Re: Hello')
    expect(replySubject('RE: Hello')).toBe('RE: Hello')
    expect(forwardSubject('Hello')).toBe('Fwd: Hello')
    expect(forwardSubject('Fw: Hello')).toBe('Fw: Hello')
  })

  it('formats the date in the user time zone', () => {
    expect(citationDate(original.date, 'America/Los_Angeles')).toBe('Sun, Nov 15 2026 10:42')
    expect(citationDate(original.date, 'Not/AZone')).toBe('Sun, Nov 15 2026 18:42')
  })

  it('writes each citation style', () => {
    const q = '> Hi Jo,\n>> earlier\n> Attached are the drawings.'
    expect(replyQuote(original, { citationStyle: 'none' })).toBe(q)
    expect(replyQuote(original, { citationStyle: 'author_said' })).toBe(`Maria Rossi said:\n${q}`)
    expect(replyQuote(original, { citationStyle: 'quote_who' })).toBe(`<quote who="Maria Rossi">\n${q}\n</quote>`)
    expect(replyQuote(original, { citationStyle: 'date_time_author', timeZone: 'America/Los_Angeles' }))
      .toBe(`On Sun, Nov 15 2026 10:42, Maria Rossi wrote:\n${q}`)
  })

  it('writes the quote line and forward header in the user language', () => {
    const q = '> Hi Jo,\n>> earlier\n> Attached are the drawings.'
    const date = citationDate(original.date, 'Europe/Berlin', 'de')
    expect(date).toMatch(/15/)
    expect(date).toMatch(/19:42/)
    const want = (de['quote.onWrote'] || 'On {date}, {name} wrote:').replace('{date}', date).replace('{name}', 'Maria Rossi')
    expect(replyQuote(original, { timeZone: 'Europe/Berlin', lang: 'de' })).toBe(`${want}\n${q}`)
    // An unknown language or a missing key falls back to English.
    expect(quoteText('xx', 'quote.said', { name: 'Ann' })).toBe('Ann said:')
  })

  it('writes the forward header', () => {
    expect(forwardText(original, { timeZone: 'UTC' })).toBe([
      '-------- Original Message --------', 'Subject: Quote for the spindle mount', 'From: Maria Rossi <maria@example.it>',
      'Date: Sun, Nov 15 2026 18:42', 'To: quotes@jo.example.com, Bo <bo@example.com>',
      'Cc: joe@example.com, Cy <cy@example.com>', '', 'Hi Jo,\n> earlier\nAttached are the drawings.'
    ].join('\n'))
  })

  it('quotes names that need it', () => {
    expect(composeFormatAddress({ name: 'Rossi, Maria', address: 'm@x.it' })).toBe('"Rossi, Maria" <m@x.it>')
    expect(composeFormatAddress({ name: '', address: 'm@x.it' })).toBe('m@x.it')
  })
})

describe('recipients', () => {
  it('replies to Reply-To, else From', () => {
    expect(replyRecipients(original, 'reply')).toEqual({ to: 'Maria Rossi <maria@example.it>', cc: '' })
    expect(replyRecipients({ ...original, replyTo: [{ name: '', address: 'sales@example.it' }] }, 'reply').to).toBe('sales@example.it')
  })

  it('reply all drops the user unless includeSelfReplyAll', () => {
    expect(replyRecipients(original, 'reply-all', { identities: ids, user: 'jo@example.com' })).toEqual({
      to: 'Maria Rossi <maria@example.it>, Bo <bo@example.com>', cc: 'Cy <cy@example.com>'
    })
    expect(replyRecipients(original, 'reply-all', { identities: ids, includeSelf: true })).toEqual({
      to: 'Maria Rossi <maria@example.it>, quotes@jo.example.com, Bo <bo@example.com>',
      cc: 'joe@example.com, Cy <cy@example.com>'
    })
  })

  it('reads mailto links', () => {
    expect(parseMailto('mailto:list@example.org?subject=Hi%20there&cc=a@b.c&body=line1%0Aline2')).toEqual({
      to: 'list@example.org', cc: 'a@b.c', bcc: '', subject: 'Hi there', body: 'line1\nline2'
    })
    expect(parseMailto('ann@example.com').to).toBe('ann@example.com')
  })
})

describe('buildComposeMessage', () => {
  const base = { identities: ids, user: 'jo@example.com', timeZone: 'America/Los_Angeles', source: { folder: 'INBOX', uid: 7 } }

  it('new: default From and the signature at the end', () => {
    const r = buildComposeMessage({ ...base, mode: 'new', original: null, source: null })
    expect(r.identity).toBe(0)
    expect(r.message.from).toBe('jo@labs.example')
    expect(r.message.body).toBe('\n\nJo Example\nExample Labs LLC')
    expect(r.signature).toEqual({ start: 0, end: r.message.body.length })
    expect(r.message.source).toBeNull()
  })

  it('reply: From is the address the original was sent to', () => {
    const r = buildComposeMessage({ ...base, mode: 'reply', original, signaturePrefs: {}, composePrefs: { requestMdn: true } })
    expect(r.identity).toBe(2)
    expect(r.message.from).toBe('quotes@jo.example.com')
    expect(r.message.subject).toBe('Re: Quote for the spindle mount')
    expect(r.message.inReplyTo).toBe('<m1@example.it>')
    expect(r.message.references).toEqual(['<r0@example.it>', '<m1@example.it>'])
    expect(r.message.source).toEqual({ folder: 'INBOX', uid: 7, mode: 'reply' })
    expect(r.message.requestMdn).toBe(true)
    expect(r.message.body.startsWith('\n\nOn Sun, Nov 15 2026 10:42, Maria Rossi wrote:\n> Hi Jo,')).toBe(true)
    expect(r.message.body.endsWith('\n\nJC')).toBe(true)
    expect(r.message.body.slice(r.signature.start, r.signature.end)).toBe('\n\nJC')
  })

  it('reply with sigFirst puts the signature above the quote', () => {
    const r = buildComposeMessage({ ...base, mode: 'reply', original, signaturePrefs: { sigFirst: true }, composePrefs: { citationStyle: 'none' } })
    expect(r.message.body).toBe('\n\nJC\n\n> Hi Jo,\n>> earlier\n> Attached are the drawings.')
    expect(r.signature).toEqual({ start: 0, end: 4 })
  })

  it('forward: no In-Reply-To, the forwarded text and the signature', () => {
    const r = buildComposeMessage({ ...base, mode: 'forward', original })
    expect(r.message.subject).toBe('Fwd: Quote for the spindle mount')
    expect(r.message.inReplyTo).toBeNull()
    expect(r.message.to).toBe('')
    expect(r.message.body).toContain('-------- Original Message --------')
    expect(r.message.source).toEqual({ folder: 'INBOX', uid: 7, mode: 'forward' })
  })

  it('inserts no signature when the user turned it off', () => {
    const off = { enabled: false }
    const n = buildComposeMessage({ ...base, mode: 'new', original: null, source: null, signaturePrefs: off })
    expect(n.message.body).toBe('')
    expect(n.signature).toBeNull()
    const r = buildComposeMessage({ ...base, mode: 'reply', original, signaturePrefs: off, composePrefs: { citationStyle: 'none' } })
    expect(r.message.body).toBe('\n\n> Hi Jo,\n>> earlier\n> Attached are the drawings.')
    expect(r.signature).toBeNull()
  })

  it('forward as attachment: no quote', () => {
    const r = buildComposeMessage({ ...base, mode: 'forward-attachment', original })
    expect(r.message.body).toBe('\n\nJC')
  })

  it('draft: reopens the fields as they were, with no new signature', () => {
    const draft = { ...original, from: [{ name: '', address: 'joe@example.com' }], to: [{ name: '', address: 'x@y.z' }], cc: [], text: 'unfinished\n\nJoe' }
    const r = buildComposeMessage({ ...base, mode: 'draft', original: draft })
    expect(r.identity).toBe(1)
    expect(r.message).toMatchObject({ from: 'joe@example.com', to: 'x@y.z', body: 'unfinished\n\nJoe', subject: 'Quote for the spindle mount' })
    expect(r.message.source).toEqual({ folder: 'INBOX', uid: 7, mode: 'draft' })
    expect(r.signature).toBeNull()
  })

  it('edit as new: copies the sent message, starts a new thread and leaves the original alone', () => {
    const sent = {
      ...original, from: [{ name: '', address: 'joe@example.com' }], to: [{ name: 'Maria Rossi', address: 'maria@example.it' }],
      cc: [{ name: '', address: 'c@example.org' }], bcc: [{ name: '', address: 'b@example.org' }], text: 'Here it is.\r\n\r\nJoe'
    }
    const r = buildComposeMessage({ ...base, mode: 'edit-as-new', original: sent })
    expect(r.identity).toBe(1)
    expect(r.message).toMatchObject({
      from: 'joe@example.com', to: 'Maria Rossi <maria@example.it>', cc: 'c@example.org', bcc: 'b@example.org',
      subject: 'Quote for the spindle mount', body: 'Here it is.\n\nJoe', inReplyTo: null, references: [], source: null
    })
    expect(r.signature).toBeNull()
  })

  it('new with a mailto link fills the fields and keeps the body above the signature', () => {
    const r = buildComposeMessage({ ...base, mode: 'new', to: 'mailto:list@example.org?subject=Join&body=subscribe', source: null })
    expect(r.message).toMatchObject({ to: 'list@example.org', subject: 'Join' })
    expect(r.message.body).toBe('subscribe\n\nJo Example\nExample Labs LLC')
    expect(r.message.body.slice(r.signature.start, r.signature.end)).toBe('\n\nJo Example\nExample Labs LLC')
  })

  it('new with subject and body from the URL: they win over the mailto and sit above the signature', () => {
    const r = buildComposeMessage({ ...base, mode: 'new', to: 'mailto:list@example.org?subject=Join&body=x', subject: 'subscribe', body: 'Please add me.\r\nThanks', source: null })
    expect(r.message).toMatchObject({ to: 'list@example.org', subject: 'subscribe' })
    expect(r.message.body).toBe('Please add me.\nThanks\n\nJo Example\nExample Labs LLC')
    expect(r.message.body.slice(r.signature.start, r.signature.end)).toBe('\n\nJo Example\nExample Labs LLC')
    const off = buildComposeMessage({ ...base, mode: 'new', subject: 's', body: 'b', source: null, signaturePrefs: { enabled: false } })
    expect(off.message.body).toBe('b')
    expect(off.signature).toBeNull()
  })

  it('reply keeps its own subject and quote over subject and body from the URL', () => {
    const r = buildComposeMessage({ ...base, mode: 'reply', original, subject: 'other', body: 'typed', composePrefs: { citationStyle: 'none' } })
    expect(r.message.subject).toBe('Re: Quote for the spindle mount')
    expect(r.message.body.startsWith('\n\n> Hi Jo,')).toBe(true)
  })

  it('a wildcard default with no match leaves the name part to the user', () => {
    const wild = [{ name: 'J', email: '*@jo.example.com', replyTo: '', signature: '', default: true }]
    expect(pickFrom(wild, { mode: 'new' })).toEqual({ index: 0, address: '' })
    const r = buildComposeMessage({ ...base, identities: wild, mode: 'new', source: null })
    expect(r.message.from).toBe('')
    expect(r.signature).toBeNull()
  })
})
