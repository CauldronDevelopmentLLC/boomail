#!/usr/bin/env node
// Load test (milestone 3.1): N simulated people use boomail through its HTTP
// API at the same time, the way the UI does. No packages beyond Node 20.
//
//   node tools/loadtest/loadtest.js --url http://127.0.0.1:3112/boomail/ \
//     --users users.json --sessions 20 --duration 120 --think 1000-4000 \
//     --who "node tools/localmail/localmail.js who" --server-port 3112
//
// Each session:
//   1. signs in and opens the events stream (SSE), kept open to the end;
//   2. then, until the time is up, picks an action, waits the think time, repeats:
//      list folders, page the INBOX list, open a message, search, save a
//      draft, send a small mail to itself (with the draft);
//   3. signs out.
//
// Options:
//   --url URL            boomail base URL (default http://127.0.0.1:3100/boomail/)
//   --users FILE         JSON: [{ "email", "password" }] or { "email": "password" }
//   --sessions N         total sessions, spread over the users in turn (default 20)
//   --per-user N         sessions per user instead of --sessions
//   --duration S         seconds of activity per session (default 60)
//   --think MS|MIN-MAX   pause between actions (default 1000-4000)
//   --ramp S             start the sessions over this many seconds (default 5)
//   --no-send            skip sends (on staging a send is real mail, to yourself)
//   --who CMD            prints {"user":{"imap":n,...}} (localmail who); sampled every 2 s
//   --server-port P      sample RSS of the process listening on P and its children
//   --json FILE          also write the results as JSON
//
// Reports p50/p95/max latency per route, errors by code, peak IMAP
// connections per user, peak server RSS, and SSE events received.

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'

// -- options ----------------------------------------------------------------------

function parseArgs(argv) {
  const o = { url: 'http://127.0.0.1:3100/boomail/', sessions: 20, duration: 60, think: '1000-4000', ramp: 5, send: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--url') o.url = next()
    else if (a === '--users') o.users = next()
    else if (a === '--sessions') o.sessions = Number(next())
    else if (a === '--per-user') o.perUser = Number(next())
    else if (a === '--duration') o.duration = Number(next())
    else if (a === '--think') o.think = next()
    else if (a === '--ramp') o.ramp = Number(next())
    else if (a === '--no-send') o.send = false
    else if (a === '--who') o.who = next()
    else if (a === '--server-port') o.serverPort = Number(next())
    else if (a === '--json') o.json = next()
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 31).map(l => l.replace(/^\/\/ ?/, '')).join('\n'))
      process.exit(0)
    } else throw new Error(`Unknown option ${a}`)
  }
  if (!o.users) throw new Error('--users FILE is required')
  if (!o.url.endsWith('/')) o.url += '/'
  const [lo, hi = lo] = String(o.think).split('-').map(Number)
  o.thinkMin = lo
  o.thinkMax = hi
  return o
}

function loadUsers(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  const list = Array.isArray(j) ? j : Object.entries(j).map(([email, password]) => ({ email, password }))
  if (!list.length) throw new Error(`${file}: no users`)
  return list
}

// -- metrics ----------------------------------------------------------------------

const timings = new Map() // route -> [ms]
const errors = new Map() // "route code" -> count
const counts = { sse: 0, sseOpen: 0, ssePeak: 0, sessions: 0, actions: 0 }

function record(route, ms) {
  if (!timings.has(route)) timings.set(route, [])
  timings.get(route).push(ms)
}

function fail(route, code) {
  const k = `${route} ${code}`
  errors.set(k, (errors.get(k) || 0) + 1)
}

const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : 0

// -- HTTP -------------------------------------------------------------------------

class Session {
  constructor(o, user, n) {
    this.o = o
    this.user = user
    this.n = n
    this.cookie = ''
    this.sse = null
    this.uids = []
  }

  async call(route, method, path, { query, body, expect = 'json' } = {}) {
    const url = new URL(path.replace(/^\//, ''), this.o.url)
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v))
    const headers = { accept: 'application/json' }
    if (this.cookie) headers.cookie = this.cookie
    if (method !== 'GET') headers['x-boomail'] = '1'
    if (body !== undefined) headers['content-type'] = 'application/json'
    const t0 = performance.now()
    let res
    try {
      res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    } catch (e) {
      fail(route, `NETWORK ${e.cause?.code || e.message}`)
      return null
    }
    const sc = res.headers.getSetCookie?.() || []
    for (const c of sc) {
      const m = /^(boomail_sid)=([^;]*)/.exec(c)
      if (m) this.cookie = m[2] ? `${m[1]}=${m[2]}` : ''
    }
    let data = null
    const text = await res.text()
    const ms = performance.now() - t0
    if (expect === 'json' && text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    if (!res.ok) {
      fail(route, data?.error?.code || `HTTP ${res.status}`)
      return null
    }
    record(route, ms)
    return data ?? true
  }

  openEvents() {
    const ctrl = new AbortController()
    const url = new URL('api/events', this.o.url)
    this.sse = { ctrl, done: null }
    const t0 = performance.now()
    this.sse.done = (async () => {
      try {
        const res = await fetch(url, { headers: { cookie: this.cookie, accept: 'text/event-stream' }, signal: ctrl.signal })
        if (!res.ok) {
          fail('notify.events', `HTTP ${res.status}`)
          return
        }
        record('notify.events (open)', performance.now() - t0)
        counts.sseOpen++
        counts.ssePeak = Math.max(counts.ssePeak, counts.sseOpen)
        const dec = new TextDecoder()
        let buf = ''
        try {
          for await (const chunk of res.body) {
            buf += dec.decode(chunk, { stream: true })
            let i
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i)
              buf = buf.slice(i + 2)
              if (/^event:|^data:/m.test(block)) counts.sse++
            }
          }
        } finally {
          counts.sseOpen--
        }
      } catch (e) {
        if (e.name !== 'AbortError') fail('notify.events', `NETWORK ${e.cause?.code || e.message}`)
      }
    })()
  }

  async login() {
    const r = await this.call('auth.login', 'POST', 'api/auth/login', { body: { email: this.user.email, password: this.user.password } })
    if (r) this.openEvents()
    return !!r
  }

  async logout() {
    this.sse?.ctrl.abort()
    await this.sse?.done
    await this.call('auth.logout', 'POST', 'api/auth/logout', { expect: 'none' })
  }

  // -- actions --

  async folders() {
    await this.call('folders.list', 'GET', 'api/folders')
  }

  async list() {
    const page = 1 + Math.floor(Math.random() * 2)
    const r = await this.call('mail.list', 'GET', 'api/messages', { query: { folder: 'INBOX', page, size: 10, sort: 'date', dir: 'desc' } })
    if (r?.messages?.length) this.uids = r.messages.map(m => m.uid)
  }

  async open() {
    if (!this.uids.length) await this.list()
    if (!this.uids.length) return
    const uid = this.uids[Math.floor(Math.random() * this.uids.length)]
    await this.call('mail.get', 'GET', 'api/message', { query: { folder: 'INBOX', uid } })
  }

  async search() {
    const q = ['the', 'report', 'meeting', 'e', 'hello'][Math.floor(Math.random() * 5)]
    await this.call('search.search', 'GET', 'api/search', { query: { folder: 'INBOX', q, where: 'all' } })
  }

  draft(subject) {
    return {
      from: this.user.email, to: this.user.email, cc: '', bcc: '', subject,
      body: `Load test message from session ${this.n}.\n`, attachments: [], priority: 'normal',
      requestMdn: false, inReplyTo: null, references: [], source: null
    }
  }

  async saveDraft() {
    const id = `lt${randomBytes(6).toString('hex')}`
    await this.call('compose.saveDraft', 'PUT', `api/drafts/${id}`, { body: this.draft(`Load test draft ${this.n}`) })
    return id
  }

  async send() {
    const id = await this.saveDraft()
    await this.call('compose.send', 'POST', 'api/send', { body: { draftId: id, message: this.draft(`Load test ${this.n}`) } })
  }

  async run() {
    const end = Date.now() + this.o.duration * 1000
    if (!(await this.login())) return
    counts.sessions++
    await this.folders()
    await this.list()
    const actions = [
      [3, () => this.list()], [3, () => this.open()], [1, () => this.folders()], [2, () => this.search()],
      [1, () => this.saveDraft()], ...(this.o.send ? [[1, () => this.send()]] : [])
    ]
    const total = actions.reduce((a, [w]) => a + w, 0)
    while (Date.now() < end) {
      await sleep(this.o.thinkMin + Math.random() * (this.o.thinkMax - this.o.thinkMin))
      if (Date.now() >= end) break
      let r = Math.random() * total
      const act = actions.find(([w]) => (r -= w) < 0)[1]
      await act()
      counts.actions++
    }
    await this.logout()
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

// -- sampling: IMAP connections and server RSS --------------------------------------

const peaks = { who: {}, rss: 0, samples: 0 }

function sampleWho(cmd) {
  const r = spawnSync('sh', ['-c', cmd], { encoding: 'utf8' })
  if (r.status !== 0) return
  try {
    const j = JSON.parse(r.stdout.trim().split('\n').pop())
    for (const [user, services] of Object.entries(j)) {
      for (const [svc, n] of Object.entries(services)) {
        peaks.who[user] ??= {}
        peaks.who[user][svc] = Math.max(peaks.who[user][svc] || 0, n)
      }
    }
  } catch {
    // ignore a bad sample
  }
}

function listenerPid(port) {
  const r = spawnSync('ss', ['-Hltnp', `sport = :${port}`], { encoding: 'utf8' })
  const m = /pid=(\d+)/.exec(r.stdout || '')
  return m ? Number(m[1]) : null
}

function rssTree(pid) {
  const kids = new Map()
  for (const d of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try {
      const stat = fs.readFileSync(`/proc/${d}/stat`, 'utf8')
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      if (!kids.has(ppid)) kids.set(ppid, [])
      kids.get(ppid).push(Number(d))
    } catch {
      // the process ended
    }
  }
  let total = 0
  const walk = p => {
    try {
      const m = /VmRSS:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${p}/status`, 'utf8'))
      if (m) total += Number(m[1]) * 1024
    } catch {
      return
    }
    for (const k of kids.get(p) || []) walk(k)
  }
  walk(pid)
  return total
}

// -- main -------------------------------------------------------------------------

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const users = loadUsers(o.users)
  const plan = []
  if (o.perUser) users.forEach(u => { for (let i = 0; i < o.perUser; i++) plan.push(u) })
  else for (let i = 0; i < o.sessions; i++) plan.push(users[i % users.length])
  const perUser = {}
  for (const u of plan) perUser[u.email] = (perUser[u.email] || 0) + 1
  console.log(`loadtest: ${plan.length} sessions (${Object.entries(perUser).map(([u, n]) => `${u} ${n}`).join(', ')}), ${o.duration} s each, think ${o.thinkMin}-${o.thinkMax} ms, ${o.url}`)

  const serverPid = o.serverPort ? listenerPid(o.serverPort) : null
  if (o.serverPort && !serverPid) console.log(`loadtest: no process found on port ${o.serverPort}; RSS not sampled`)
  const rss0 = serverPid ? rssTree(serverPid) : 0
  const sample = () => {
    peaks.samples++
    if (o.who) sampleWho(o.who)
    if (serverPid) peaks.rss = Math.max(peaks.rss, rssTree(serverPid))
  }
  sample()
  const timer = setInterval(sample, 2000)
  const t0 = Date.now()
  await Promise.all(plan.map(async (u, i) => {
    await sleep((o.ramp * 1000 * i) / plan.length)
    await new Session(o, u, i + 1).run()
  }))
  clearInterval(timer)
  sample()
  // Connections left after every session signed out.
  let after = null
  if (o.who) {
    await sleep(1500)
    const r = spawnSync('sh', ['-c', o.who], { encoding: 'utf8' })
    try {
      after = JSON.parse(r.stdout.trim().split('\n').pop())
    } catch {
      after = null
    }
  }
  const rssEnd = serverPid ? rssTree(serverPid) : 0
  report(o, { wall: (Date.now() - t0) / 1000, rss0, rssEnd, after, sessionsPlanned: plan.length })
}

function report(o, extra) {
  const routes = [...timings.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([route, list]) => {
    const s = [...list].sort((a, b) => a - b)
    return { route, n: s.length, p50: Math.round(pct(s, 50)), p95: Math.round(pct(s, 95)), max: Math.round(s[s.length - 1]) }
  })
  const errs = Object.fromEntries([...errors.entries()].sort((a, b) => b[1] - a[1]))
  const mb = b => `${(b / 1048576).toFixed(0)} MB`
  console.log(`\nwall ${extra.wall.toFixed(0)} s, sessions signed in ${counts.sessions}/${extra.sessionsPlanned}, actions ${counts.actions}, SSE peak open ${counts.ssePeak}, SSE events ${counts.sse}`)
  console.log('\nroute                          n     p50 ms   p95 ms   max ms')
  for (const r of routes) console.log(`${r.route.padEnd(28)} ${String(r.n).padStart(5)} ${String(r.p50).padStart(8)} ${String(r.p95).padStart(8)} ${String(r.max).padStart(8)}`)
  console.log('\nerrors')
  if (!Object.keys(errs).length) console.log('  none')
  for (const [k, n] of Object.entries(errs)) console.log(`  ${String(n).padStart(5)}  ${k}`)
  if (o.who) {
    console.log('\npeak connections per user (Dovecot)')
    for (const [u, svc] of Object.entries(peaks.who)) console.log(`  ${u.padEnd(28)} ${Object.entries(svc).map(([k, v]) => `${k} ${v}`).join(', ')}`)
    console.log(`  after sign-out: ${JSON.stringify(extra.after)}`)
  }
  if (extra.rss0) console.log(`\nserver RSS (process on port ${o.serverPort} and children): start ${mb(extra.rss0)}, peak ${mb(peaks.rss)}, end ${mb(extra.rssEnd)}`)
  if (o.json) {
    fs.writeFileSync(o.json, JSON.stringify({ options: o, counts, routes, errors: errs, peakConnections: peaks.who, connectionsAfter: extra.after, rss: { start: extra.rss0, peak: peaks.rss, end: extra.rssEnd }, wall: extra.wall }, null, 2))
  }
}

main().catch(e => {
  console.error(`loadtest: ${e.message}`)
  process.exit(1)
})
