// Builds the two attachment fixtures for ai@example.com and the messages that
// carry them, byte for byte the same on every run:
//   _attachments/venue-contract.pdf     PDF 1.4, one page, plain text (pdfjs-dist extracts it)
//   _attachments/revised-quote.docx     a zip with word/document.xml (deflated) and the parts Word needs
//   INBOX/007-kitchen-quote-docx.eml    carries the DOCX as part 2
//   INBOX/013-venue-contract-pdf.eml    carries the PDF as part 2
//
// Run from the repo root after a change: node "test/fixtures/mail/ai@example.com/_attachments/make.js"

import { writeFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('./', import.meta.url))
const INBOX = fileURLToPath(new URL('../INBOX/', import.meta.url))

// ---------------------------------------------------------------------------
// PDF

export const PDF_LINES = [
  'Lakeside Lodge - Event contract LL-2027-0114',
  'Client: Acme Corp, contact Dana Whitfield',
  'Event: Team offsite, 14 to 16 January 2027, 18 guests',
  'Rooms: 18 single rooms, 2 nights, breakfast included',
  'Meeting room: Birch Hall, 09:00 to 17:00 each day',
  'Total: 9,840.00 EUR. Deposit: 1,500.00 EUR due by 2026-12-04.',
  'Cancellation: free until 2026-12-15, then 50 percent of the total.',
  'Sign and return by 2026-12-01 to hold the dates.'
]

const pdfString = t => '(' + t.replace(/[\\()]/g, c => '\\' + c) + ')'

export function buildPdf(lines = PDF_LINES) {
  const stream = ['BT', '/F1 11 Tf'].concat(lines.map((l, i) => `1 0 0 1 72 ${740 - i * 18} Tm ${pdfString(l)} Tj`), ['ET']).join('\n') + '\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Title (Event contract LL-2027-0114) /Producer (boomail fixtures) >>'
  ]
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

// ---------------------------------------------------------------------------
// DOCX (a zip). Runs are split mid-word and the table uses cells, as Word
// writes them, so a text extractor has to join runs and walk tables.

const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const run = (t, bold) => `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`
const para = (...runs) => `<w:p>${runs.join('')}</w:p>`
const cell = t => `<w:tc><w:p>${run(t)}</w:p></w:tc>`
const row = cells => `<w:tr>${cells.map(cell).join('')}</w:tr>`

export const DOCX_ROWS = [
  ['Item', 'Amount (USD)'],
  ['Demolition & disposal', '2,100.00'],
  ['Cabinets (shaker, white oak)', '7,450.00'],
  ['Quartz countertops', '4,300.00'],
  ['Plumbing & electrical', '3,150.00'],
  ['Paint & finishing', '1,450.00'],
  ['Total', '18,450.00']
]

export function documentXml() {
  const body = [
    para(run('Lopez Build', true), run(' - Revised quote Q-2026-044')),
    para(run('For: kitchen renovation at 12 Alder Street')),
    para(run('Dear client, here is the revised quote with the oak cab'), run('inets you asked about.')),
    `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${DOCX_ROWS.map(row).join('')}</w:tbl>`,
    para(run('Start date: 2027-01-11.'), '<w:r><w:tab/></w:r>', run('Duration: about 4 weeks.')),
    para(run('This quote is valid until 2026-12-18.'), '<w:r><w:br/></w:r>', run('Maria Lopez, Lopez Build'))
  ].join('')
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}<w:sectPr/></w:body></w:document>`
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>'
const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>'

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// 2026-11-21 16:00:00 in MS-DOS form, for every entry.
const DOS_TIME = 16 << 11
const DOS_DATE = ((2026 - 1980) << 9) | (11 << 5) | 21

export function zip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const { name, data, deflate } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const body = deflate ? deflateRawSync(data, { level: 9 }) : data
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0, 6)
    head.writeUInt16LE(deflate ? 8 : 0, 8)
    head.writeUInt16LE(DOS_TIME, 10)
    head.writeUInt16LE(DOS_DATE, 12)
    head.writeUInt32LE(crc32(data), 14)
    head.writeUInt32LE(body.length, 18)
    head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(nameBuf.length, 26)
    head.writeUInt16LE(0, 28)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    head.copy(central, 6, 4, 30)
    central.writeUInt32LE(offset, 42)
    locals.push(head, nameBuf, body)
    centrals.push(central, nameBuf)
    offset += head.length + nameBuf.length + body.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

export function buildDocx() {
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES) },
    { name: '_rels/.rels', data: Buffer.from(RELS) },
    { name: 'word/document.xml', data: Buffer.from(documentXml()), deflate: true }
  ])
}

// ---------------------------------------------------------------------------
// The messages

const b64 = buf => buf.toString('base64').replace(/.{76}/g, '$&\r\n').replace(/\r\n$/, '')
const crlf = lines => lines.join('\r\n') + '\r\n'

function withAttachment(headers, boundary, text, { type, name, data }) {
  return crlf([
    ...headers,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 7bit',
    '',
    ...text,
    `--${boundary}`,
    `Content-Type: ${type}; name="${name}"`,
    `Content-Disposition: attachment; filename="${name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64(data),
    `--${boundary}--`
  ])
}

export function kitchenQuoteEml(docx = buildDocx()) {
  return withAttachment([
    'Return-Path: <maria@lopezbuild.example>',
    'Delivered-To: ai@example.com',
    'Authentication-Results: mail.boomail.test;',
    '\tdkim=pass header.d=lopezbuild.example header.s=sel1 header.b=Kp3x9QaB;',
    '\tspf=pass (mail.boomail.test: domain of maria@lopezbuild.example designates 198.51.100.61 as permitted sender) smtp.mailfrom=maria@lopezbuild.example;',
    '\tdmarc=pass (policy=quarantine) header.from=lopezbuild.example',
    'X-Rspamd-Score: -1.20',
    'X-Spamd-Result: default: False [-1.20 / 15.00];',
    '\tDMARC_POLICY_ALLOW(-0.50)[lopezbuild.example,quarantine];',
    '\tR_DKIM_ALLOW(-0.20)[lopezbuild.example:s=sel1];',
    '\tR_SPF_ALLOW(-0.20)[+ip4:198.51.100.61];',
    '\tMIME_GOOD(-0.10)[multipart/mixed,text/plain];',
    '\tMID_RHS_MATCH_FROM(0.00)[];',
    '\tASN(0.00)[asn:64500, ipnet:198.51.100.0/24, country:US]',
    'Received: from smtp.lopezbuild.example (smtp.lopezbuild.example [198.51.100.61])',
    '\tby mail.boomail.test (Postfix) with ESMTPS id 7C1A2',
    '\tfor <ai@example.com>; Sun, 22 Nov 2026 00:20:07 +0000 (UTC)',
    'Received: from [10.0.0.23] (c-10-0-0-23.lopezbuild.example [10.0.0.23])',
    '\tby smtp.lopezbuild.example (Postfix) with ESMTPSA id 1F0E9',
    '\tfor <ai@example.com>; Sat, 21 Nov 2026 16:20:03 -0800 (PST)',
    'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=lopezbuild.example; s=sel1;',
    '\th=from:to:subject:date:message-id:in-reply-to:references; bh=Zm9vYmFy; b=Kp3x9QaB',
    'From: Maria Lopez <maria@lopezbuild.example>',
    'To: ai@example.com',
    'Subject: Re: Kitchen renovation quote',
    'Date: Sat, 21 Nov 2026 16:20:00 -0800',
    'Message-ID: <kitchen-4@lopezbuild.example>',
    'In-Reply-To: <kitchen-3@example.com>',
    'References: <kitchen-1@example.com> <kitchen-2@lopezbuild.example>',
    ' <kitchen-3@example.com>'
  ], 'mix-ai-7', [
    'Hi,',
    '',
    'thanks for the questions. The revised quote is attached: white oak',
    'cabinets, quartz countertops, total 18,450.00 USD. We can start on',
    '2027-01-11 if you confirm by 2026-12-18.',
    '',
    'Best,',
    'Maria',
    '',
    'On Fri, 13 Nov 2026 09:15 -0500, ai@example.com wrote:',
    '> Could you price white oak instead of maple, and quartz instead of',
    '> laminate? And when could you start?',
    '',
    '-- ',
    'Maria Lopez | Lopez Build | +1 555 0142'
  ], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: 'revised-quote.docx', data: docx })
}

export function venueContractEml(pdf = buildPdf()) {
  return withAttachment([
    'Return-Path: <dana@acme-corp.example>',
    'Delivered-To: ai@example.com',
    'Authentication-Results: mail.boomail.test;',
    '\tdkim=pass header.d=acme-corp.example header.s=google header.b=Qm4tA0cX;',
    '\tspf=pass (mail.boomail.test: domain of dana@acme-corp.example designates 192.0.2.77 as permitted sender) smtp.mailfrom=dana@acme-corp.example;',
    '\tdmarc=pass (policy=none) header.from=acme-corp.example',
    'X-Rspamd-Score: -2.60',
    'X-Spamd-Result: default: False [-2.60 / 15.00];',
    '\tDMARC_POLICY_ALLOW(-0.50)[acme-corp.example,none];',
    '\tR_DKIM_ALLOW(-0.20)[acme-corp.example:s=google];',
    '\tR_SPF_ALLOW(-0.20)[+ip4:192.0.2.77];',
    '\tKNOWN_SENDER(-1.50)[];',
    '\tMIME_GOOD(-0.10)[multipart/mixed,text/plain];',
    '\tHAS_ATTACHMENT(0.00)[]',
    'Received: from mail-out.acme-corp.example (mail-out.acme-corp.example [192.0.2.77])',
    '\tby mail.boomail.test (Postfix) with ESMTPS id 7C1B9',
    '\tfor <ai@example.com>; Mon, 23 Nov 2026 08:10:06 +0000 (UTC)',
    'Received: by mail-out.acme-corp.example with HTTP; Mon, 23 Nov 2026 09:10:01 +0100',
    'From: Dana Whitfield <dana@acme-corp.example>',
    'To: ai@example.com, Tom Becker <tom@acme-corp.example>',
    'Subject: Re: Team offsite in January',
    'Date: Mon, 23 Nov 2026 09:10:00 +0100',
    'Message-ID: <offsite-4@acme-corp.example>',
    'In-Reply-To: <offsite-3@acme-corp.example>',
    'References: <offsite-1@acme-corp.example> <offsite-2@example.com>',
    ' <offsite-3@acme-corp.example>'
  ], 'mix-ai-13', [
    'Hi both,',
    '',
    'Lakeside Lodge it is. The contract is attached. Can one of you sign and',
    'send it back by 2026-12-01? The deposit of 1,500.00 EUR is due by',
    '2026-12-04.',
    '',
    'Dana'
  ], { type: 'application/pdf', name: 'venue-contract.pdf', data: pdf })
}

export function writeAll() {
  const pdf = buildPdf()
  const docx = buildDocx()
  writeFileSync(HERE + 'venue-contract.pdf', pdf)
  writeFileSync(HERE + 'revised-quote.docx', docx)
  writeFileSync(INBOX + '007-kitchen-quote-docx.eml', kitchenQuoteEml(docx))
  writeFileSync(INBOX + '013-venue-contract-pdf.eml', venueContractEml(pdf))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writeAll()
