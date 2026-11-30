// Keeps one nuxt dev server running for the browser tests, so a test run
// does not start and compile a new one each time (about a minute).
//
//   BOOMAIL_BUILD_DIR=.nuxt-x BOOMAIL_E2E_PORT=3113 node scripts/e2e-server.js start
//   BOOMAIL_BUILD_DIR=.nuxt-x BOOMAIL_E2E_PORT=3113 npx playwright test <specs>
//   BOOMAIL_BUILD_DIR=.nuxt-x BOOMAIL_E2E_PORT=3113 node scripts/e2e-server.js stop
//
// start returns once the app answers; Playwright then reuses the server
// (reuseExistingServer in playwright.config.js). The server picks up edits
// itself. The command and environment come from playwright.config.js, so a
// reused server is the same as one Playwright would start.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import config from '../playwright.config.js'

const ws = config.webServer
const PORT = Number(process.env.BOOMAIL_E2E_PORT || 3100)
const TAG = (process.env.BOOMAIL_BUILD_DIR || '').replace(/^\.nuxt-?/, '') || 'main'
const dir = path.resolve(`.data/e2e-${TAG}`)
const pidFile = path.join(dir, 'dev-server.pid')
const logFile = path.join(dir, 'dev-server.log')

async function answers() {
  try {
    const r = await fetch(ws.url, { signal: AbortSignal.timeout(5000) })
    return r.status < 500
  } catch { return false }
}

function running() {
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8'))
    process.kill(pid, 0)
    return pid
  } catch { return 0 }
}

async function start() {
  if (!ws) throw new Error('BOOMAIL_E2E_URL is set: no local server to start.')
  if (await answers()) { console.log(`already running: ${ws.url}`); return }
  fs.mkdirSync(dir, { recursive: true })
  const out = fs.openSync(logFile, 'a')
  const child = spawn('sh', ['-c', ws.command], {
    env: { ...process.env, ...ws.env }, detached: true, stdio: ['ignore', out, out]
  })
  child.unref()
  fs.writeFileSync(pidFile, String(child.pid))
  const until = Date.now() + ws.timeout
  while (Date.now() < until) {
    if (await answers()) { console.log(`running: ${ws.url} (pid ${child.pid}, log ${logFile})`); return }
    await new Promise(r => setTimeout(r, 1000))
  }
  throw new Error(`no answer from ${ws.url}; see ${logFile}`)
}

function stop() {
  const pid = running()
  if (!pid) { console.log('not running'); return }
  try { process.kill(-pid, 'SIGTERM') } catch { process.kill(pid, 'SIGTERM') }
  fs.rmSync(pidFile, { force: true })
  console.log(`stopped pid ${pid} (port ${PORT})`)
}

const cmd = process.argv[2]
if (cmd === 'start') await start()
else if (cmd === 'stop') stop()
else { console.error('usage: node scripts/e2e-server.js start|stop'); process.exit(2) }
