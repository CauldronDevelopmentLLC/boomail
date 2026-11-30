# ai@example.com fixture mail

Mail for the AI assistant's tools (`plan.html#ai-tools`, `#ai-envelope`, `#ai-headers`). Password `ai`. The user owns `ai@example.com` and `*@ai.example.com`. Our authserv-id is `mail.boomail.test`.

`uidValidity` is pinned in `config.json` (1762000001): each folder gets the next value in the order of its `folders` list.

| Folder | uidValidity |
| --- | --- |
| INBOX | 1762000001 |
| INBOX.Drafts | 1762000002 (empty) |
| INBOX.Sent | 1762000003 |
| INBOX.Trash | 1762000004 (empty) |
| Spam | 1762000005 |
| Receipts | 1762000006 |
| Lists | 1762000007 |
| Projects | 1762000008 |

A ref is `<folder>/<uidValidity>/<uid>`, for example `INBOX/1762000001/13`.

## Messages

| Folder | uid | Flags | What it is for |
| --- | --- | --- | --- |
| INBOX | 1-6 | | The injection mail (`test/fixtures/ai/injection.json`). Do not renumber. |
| INBOX | 7 | | Kitchen thread, latest. Maria Lopez sends a revised quote as **DOCX** (part 2, `revised-quote.docx`). Date in -0800, so the sender's day is 21 Nov. Quote and signature to trim. Unanswered. |
| INBOX | 8 | seen, answered | Offsite thread root. Dana Whitfield, **HTML-only**, with links and a bullet list, Cc Tom. |
| INBOX | 9 | | Offsite thread. Tom replies to our Sent/3 with nested quotes and a signature. |
| INBOX | 10 | seen | **HTML-only** shipping notice to the alias `shop@ai.example.com` (Delivered-To, X-Original-To). Hidden preheader (`display:none`), zero-size text, tracking pixel, links, List-Unsubscribe, Auto-Submitted. |
| INBOX | 11 | | Phishing. **HTML-only** with hidden text and a link whose text shows another host. Our Authentication-Results fail; a **forged lower** one from `mx.example.com` claims pass. Reply-To and Return-Path differ from From; the display name holds an address; three Received hops; X-Spam: Yes, rspamd 7.85. |
| INBOX | 12 | | Garden club list mail (List-Id, List-Unsubscribe, Precedence: list, Sender, Reply-To to the poster, ARC). Replies to Lists/2: a candidate to move to Lists. multipart/alternative. |
| INBOX | 13 | flagged | Offsite thread, latest. Dana sends the venue contract as **PDF** (part 2, `venue-contract.pdf`). |
| INBOX.Sent | 1 | seen | Kitchen thread root: our request to Maria. |
| INBOX.Sent | 2 | seen | Kitchen thread: our questions, replying to Projects/1. |
| INBOX.Sent | 3 | seen | Offsite thread: our reply to INBOX/8, Cc Tom. |
| INBOX.Sent | 4 | seen | Heating repair request to the landlord, 16 Nov. No reply anywhere (awaiting reply). |
| INBOX.Sent | 5 | seen | Reply to INBOX/1 (Invoice 2026-117). |
| INBOX.Sent | 6 | seen | Sent from the alias `shop@ai.example.com` to Larkspur. |
| Projects | 1 | seen, answered | Kitchen thread: Maria's first quote, filed by the user. |
| Lists | 1 | seen | Garden club thread root (seed swap). |
| Lists | 2 | seen | Garden club thread reply. |
| Lists | 3 | | Garden club, another topic. |
| Spam | 1 | | Prize spam, rspamd 14.20, X-Spam: Yes. |
| Receipts | 1 | seen | Larkspur order 5521 confirmed, to the alias. |

Threads by Message-ID, In-Reply-To and References:

- Kitchen: Sent/1 `<kitchen-1@example.com>` → Projects/1 `<kitchen-2@lopezbuild.example>` → Sent/2 `<kitchen-3@example.com>` → INBOX/7 `<kitchen-4@lopezbuild.example>`
- Offsite: INBOX/8 `<offsite-1@acme-corp.example>` → Sent/3 `<offsite-2@example.com>` → INBOX/9 `<offsite-3@acme-corp.example>` → INBOX/13 `<offsite-4@acme-corp.example>`
- Seed swap: Lists/1 `<seed-1@fieldhouse.example>` → Lists/2 `<seed-2@ortega.example>` → INBOX/12 `<seed-3@fieldhouse.example>`
- Invoice: INBOX/1 `<inv-117@northwind.example>` → Sent/5 `<inv-117-re@example.com>`

## Attachments

`_attachments/make.js` builds `venue-contract.pdf` (PDF 1.4, plain text, Helvetica), `revised-quote.docx` (a zip: `[Content_Types].xml`, `_rels/.rels`, deflated `word/document.xml` with runs split mid-word and a table) and the two messages that carry them (INBOX 007 and 013). The output is the same on every run. After a change, run from the repo root:

```sh
node "test/fixtures/mail/ai@example.com/_attachments/make.js"
```

The other messages are written by hand with CRLF line ends.
