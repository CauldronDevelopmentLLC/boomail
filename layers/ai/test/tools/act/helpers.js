// Test helpers for the act tools: a small stub mail world built from the
// ai@example.com fixtures, and callTool(), which checks the arguments and the
// result against shared/ai-tools.js like B1's loop does.

import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import PostalMime from 'postal-mime'
import { createToolContext } from '#shared/server-helpers.js'
import { TOOLS, checkToolArgs } from '#shared/ai-tools.js'
import { check } from '#shared/schema.js'

const FIXTURES = fileURLToPath(new URL('../../../../../test/fixtures/', import.meta.url))
export const fixture = path => readFileSync(FIXTURES + path)

export const INBOX_V = 1762000001
export const SENT_V = 1762000002
export const USER = 'ai@example.com'

const enc = new TextEncoder()
const NO_FLAGS = { seen: false, answered: false, flagged: false, draft: false, forwarded: false, mdnSent: false }

const SENT_RAW = [
  'From: AI User <ai@example.com>',
  'To: Bob <bob@x.example>, ai@example.com',
  'Cc: Carol <carol@y.example>',
  'Subject: Re: Plans',
  'Date: Tue, 17 Nov 2026 10:00:00 +0000',
  'Message-ID: <sent-1@example.com>',
  'In-Reply-To: <plans-1@x.example>',
  'References: <plans-0@x.example> <plans-1@x.example>',
  '',
  'See you there.',
  ''
].join('\r\n')

async function folderOf(raws, uidValidity) {
  const messages = []
  let uid = 1
  for (const raw of raws) {
    const p = await PostalMime.parse(raw)
    messages.push({
      uid: uid++,
      raw: raw instanceof Uint8Array ? raw : enc.encode(raw),
      summary: {
        uid: uid - 1,
        from: p.from ? [{ name: p.from.name || '', address: p.from.address || '' }] : [],
        to: (p.to || []).map(a => ({ name: a.name || '', address: a.address || '' })),
        cc: (p.cc || []).map(a => ({ name: a.name || '', address: a.address || '' })),
        subject: p.subject || '',
        date: new Date(p.date).toISOString().replace(/\.\d+Z$/, 'Z'),
        size: raw.length,
        flags: { ...NO_FLAGS },
        attachment: (p.attachments || []).length > 0,
        depth: 0
      }
    })
  }
  return { uidValidity, messages }
}

const dir = 'mail/ai@example.com/INBOX/'
const inboxRaws = readdirSync(FIXTURES + dir).filter(f => /^00[1-6]-.*\.eml$/.test(f)).sort().map(f => fixture(dir + f))

// A fresh world each call: { folders: Map(path -> { uidValidity, messages }) }.
export async function mailWorld() {
  const folders = new Map([
    ['INBOX', await folderOf(inboxRaws.map(b => new Uint8Array(b)), INBOX_V)],
    ['Sent', await folderOf([SENT_RAW], SENT_V)],
    ['Archive', { uidValidity: 1762000003, messages: [] }],
    ['Trash', { uidValidity: 1762000004, messages: [] }],
    ['Lists.FSB', { uidValidity: 1762000005, messages: [] }]
  ])
  const ROLES = { INBOX: 'inbox', Sent: 'sent', Archive: 'archive', Trash: 'trash' }
  const get = name => {
    const f = folders.get(name)
    if (!f) throw Object.assign(new Error('No folder'), { code: 'NOT_FOUND' })
    return f
  }
  const node = (path, extra = {}) => ({
    path, name: path.split('.').pop(), parent: path.includes('.') ? path.split('.').slice(0, -1).join('.') : null,
    level: path.split('.').length - 1, role: ROLES[path] || null, total: folders.get(path)?.messages.length || 0, unseen: 0,
    subscribed: true, noSelect: false, ...extra
  })
  const headerBlock = raw => {
    const t = new TextDecoder().decode(raw)
    const i = t.search(/\r?\n\r?\n/)
    return i < 0 ? t : t.slice(0, i) + '\r\n'
  }
  const calls = []
  const mailStore = {
    async listFolders() {
      calls.push(['listFolders'])
      return { delimiter: '.', folders: [node('INBOX'), node('Sent'), node('Archive'), node('Trash'), node('Lists', { noSelect: true }), node('Lists.FSB')] }
    },
    async status(folder) {
      const f = get(folder)
      return { total: f.messages.length, unseen: 0, uidValidity: f.uidValidity, uidNext: f.messages.length + 1 }
    },
    async summaries(folder, uids) {
      calls.push(['summaries', folder, uids])
      const f = get(folder)
      return { uidValidity: f.uidValidity, messages: uids.map(u => f.messages.find(m => m.uid === u)?.summary).filter(Boolean) }
    },
    async fetchHeaders(folder, uids) {
      calls.push(['fetchHeaders', folder, uids])
      const f = get(folder)
      return { uidValidity: f.uidValidity, headers: uids.map(u => f.messages.find(m => m.uid === u)).filter(Boolean).map(m => ({ uid: m.uid, raw: headerBlock(m.raw) })) }
    },
    async fetchMessage(folder, uid) {
      calls.push(['fetchMessage', folder, uid])
      const f = get(folder)
      const m = f.messages.find(x => x.uid === uid)
      if (!m) throw Object.assign(new Error('No message'), { code: 'NOT_FOUND' })
      return { uid, uidValidity: f.uidValidity, flags: [], size: m.raw.length, internalDate: m.summary.date, raw: m.raw }
    },
    async search(folder, opts) {
      calls.push(['search', folder, opts])
      const f = get(folder)
      let hits = f.messages
      if (opts.q && opts.where === 'from') hits = hits.filter(m => JSON.stringify(m.summary.from).toLowerCase().includes(opts.q.toLowerCase()))
      else if (opts.q) hits = hits.filter(m => new TextDecoder().decode(m.raw).toLowerCase().includes(opts.q.toLowerCase()))
      const uids = hits.map(m => m.uid).reverse()
      return opts.countOnly ? { uidValidity: f.uidValidity, uids: [], count: uids.length } : { uidValidity: f.uidValidity, uids }
    },
    async fetchPart(folder, uid, part) {
      calls.push(['fetchPart', folder, uid, part])
      const f = get(folder)
      const m = f.messages.find(x => x.uid === uid)
      if (!m) throw Object.assign(new Error('No message'), { code: 'NOT_FOUND' })
      const parts = splitParts(new TextDecoder('latin1').decode(m.raw))
      const p = parts[Number(part) - 1]
      if (!p || part.includes('.')) throw Object.assign(new Error('No part'), { code: 'NOT_FOUND' })
      return { headers: latin1Bytes(p.headers), body: latin1Bytes(p.body) }
    }
  }
  return { folders, mailStore, calls }
}

export const latin1Bytes = s => Uint8Array.from(s, c => c.charCodeAt(0) & 255)

// Top-level parts of a multipart message: [{ headers, body }]. A single-part
// message is one part.
export function splitParts(raw) {
  const i = raw.search(/\r?\n\r?\n/)
  const head = raw.slice(0, i), body = raw.slice(i).replace(/^\r?\n\r?\n/, '')
  const b = /boundary="?([^";\r\n]+)"?/i.exec(head)
  if (!b) return [{ headers: head + '\r\n', body }]
  return body.split(`--${b[1]}`).slice(1).filter(p => !p.startsWith('--')).map(p => {
    const t = p.replace(/^\r?\n/, '')
    const j = t.search(/\r?\n\r?\n/)
    return { headers: t.slice(0, j) + '\r\n', body: t.slice(j).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '') }
  })
}

// A tool ctx on the stub world. opts: createToolContext() options.
export async function toolContext(opts = {}) {
  const world = await mailWorld()
  const t = createToolContext({
    user: USER,
    mailStore: world.mailStore,
    prefs: { identities: { addresses: [{ email: 'ai@example.com', name: 'AI User', default: true }, { email: '*@ai.example' }] } },
    ...opts
  })
  return { ...t, world }
}

// Checks args like the loop, runs the tool, checks the result.
export async function callTool(ctx, mod, args) {
  const a = checkToolArgs(mod.name, args)
  if (!a.ok) throw new Error(`bad args for ${mod.name}: ${JSON.stringify(a.errors)}`)
  const result = await mod.run(ctx, a.value)
  const r = check(TOOLS[mod.name].result, result)
  if (!r.ok) throw new Error(`bad result from ${mod.name}: ${JSON.stringify(r.errors)}`)
  return r.value
}

export const ref = (uid, folder = 'INBOX', v = folder === 'INBOX' ? INBOX_V : SENT_V) => `${folder}/${v}/${uid}`
