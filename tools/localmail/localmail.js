#!/usr/bin/env node
// Local mail servers for testing the real adapters on a dev machine, as the
// current user: no root, nothing installed system-wide.
//
// It runs Dovecot 2.4 (IMAP, ManageSieve, LMTP with Pigeonhole Sieve) and,
// when it can, Postfix 3.10 on loopback ports, from Debian packages unpacked
// into a directory (LOCALMAIL_ROOT, holding usr/sbin/dovecot, usr/lib/dovecot,
// usr/sbin/postfix, usr/lib/postfix ...). Without Postfix it runs Postfix's
// smtp-sink instead, which accepts any sender.
//
//   node tools/localmail/localmail.js start     write the config, start the servers, seed the mail
//   node tools/localmail/localmail.js start --fg      Dovecot in the foreground (Ctrl-C stops it)
//   node tools/localmail/localmail.js stop      stop everything
//   node tools/localmail/localmail.js status    which servers run
//   node tools/localmail/localmail.js seed      seed the test mail again (after reset)
//   node tools/localmail/localmail.js seed --bulk <folder> <n> [user]   n varied messages in one folder
//   node tools/localmail/localmail.js reset     stop and delete the run dir
//   node tools/localmail/localmail.js env       print the env for tests (eval "$(... env)")
//   node tools/localmail/localmail.js who       open IMAP/ManageSieve connections per user (doveadm who), as JSON
//
// Settings (env):
//   LOCALMAIL_ROOT     the unpacked packages (required)
//   LOCALMAIL_RUN      config, mail and logs (default: <root>/../localmail-run)
//   LOCALMAIL_SOCKETS  Dovecot base_dir with the LMTP and auth sockets and the
//                      modules link. Unix socket paths must be short (108
//                      bytes) and the link must be exactly as long as
//                      /usr/lib/dovecot/modules, so this is /tmp/bmlm-<id>
//                      (6 hex characters), not in the run dir.
//   LOCALMAIL_IMAP_PORT 10143, LOCALMAIL_SIEVE_PORT 14190, LOCALMAIL_SMTP_PORT 10587
//   LOCALMAIL_USERIP_LIMIT  IMAP connections per user and IP (default 100; the server has 10)
//
// Dovecot 2.4 hard-codes paths under /usr, which do not exist here:
//   /usr/bin/doveconf   the master execs it to read the config. We run
//                       doveconf ourselves: doveconf -c conf -F dovecot ...,
//                       which hands the parsed config to dovecot.
//   /usr/lib/dovecot/modules
//                       plugins, the SSL module and the Pigeonhole settings.
//                       We copy every binary and library that holds this
//                       string into <run>/dovecot/ and replace it with
//                       /tmp/bmlm-<id>/modules (the same length), a symlink to
//                       the unpacked modules. The packaged files are not touched.
//   /usr/lib/dovecot/*  service executables: every service gets an absolute path.
// The patched libraries come first in LD_LIBRARY_PATH, which reaches the
// child processes through import_environment.
//
// The Dovecot config uses the deploy/dovecot/boomail.d snippets, with only
// the paths, ports and the socket owner rewritten, so it checks their syntax.
// The optional full-text search snippet (70-boomail-fts.conf) is used only when
// LOCALMAIL_ROOT also holds the unpacked dovecot-flatcurve package.
// Users are the test accounts from test/fixtures/mail/config.json with longer
// local passwords (LOCAL_PASSWORDS below); mail is appended from the fixtures.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { postfixStart, postfixStop, postfixRunning } from './postfix.js'
import { seed, bulk, PROBE_USER } from './seed.js'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const FIXTURES = path.join(REPO, 'test/fixtures/mail')
const DEPLOY = path.join(REPO, 'deploy')

// Local passwords: 8 characters or more (SHA512-CRYPT in the passwd-file).
export const LOCAL_PASSWORDS = {
  'test@example.com': 'test-pass-1',
  'ann@example.com': 'ann-pass-12',
  'jo@example.com': 'boo-pass-12'
}
// An extra account for the LMTP and Sieve probe, so the fixtures stay as they are.
const PROBE_PASSWORD = 'probe-pass-1'

const env = process.env
const PORTS = {
  imap: Number(env.LOCALMAIL_IMAP_PORT || 10143),
  sieve: Number(env.LOCALMAIL_SIEVE_PORT || 14190),
  smtp: Number(env.LOCALMAIL_SMTP_PORT || 10587)
}

function settings() {
  const root = env.LOCALMAIL_ROOT && path.resolve(env.LOCALMAIL_ROOT)
  if (!root || !fs.existsSync(path.join(root, 'usr/sbin/dovecot'))) {
    die('Set LOCALMAIL_ROOT to the directory that holds usr/sbin/dovecot (the unpacked packages).')
  }
  const run = path.resolve(env.LOCALMAIL_RUN || path.join(root, '..', 'localmail-run'))
  const id = createHash('sha1').update(run).digest('hex').slice(0, 6)
  const sockets = path.resolve(env.LOCALMAIL_SOCKETS || `/tmp/bmlm-${id}`)
  if (Buffer.byteLength(path.join(sockets, 'login/imap-urlauth-login')) > 100) die(`LOCALMAIL_SOCKETS is too long for unix sockets: ${sockets}`)
  const lib = path.join(root, 'usr/lib/dovecot')
  return {
    root, run, sockets, lib,
    etc: path.join(run, 'etc'),
    bin: path.join(run, 'dovecot'),
    vmail: path.join(run, 'vmail'),
    log: path.join(run, 'log'),
    conf: path.join(run, 'etc/dovecot.conf'),
    me: os.userInfo(),
    group: groupName()
  }
}

function groupName() {
  const r = spawnSync('id', ['-gn'], { encoding: 'utf8' })
  return r.stdout.trim()
}

function die(msg) {
  console.error(`localmail: ${msg}`)
  process.exit(1)
}

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
  if (r.status !== 0 && !opts.allowFail) die(`${cmd} ${args.join(' ')} failed:\n${r.stdout || ''}${r.stderr || ''}`)
  return r
}

const libPath = s => `${s.bin}:${s.lib}`
const dovecotEnv = s => ({ ...process.env, LD_LIBRARY_PATH: libPath(s) })

// -- config ---------------------------------------------------------------------

const SERVICES = {
  anvil: 'anvil', auth: 'auth', 'auth-worker': 'auth -w', dict: 'dict', 'dict-async': 'dict', 'dict-expire': 'dict-expire',
  'dns-client': 'dns-client', doveadm: 'doveadm-server', imap: 'imap', 'imap-hibernate': 'imap-hibernate', 'imap-login': 'imap-login',
  'imap-urlauth': 'imap-urlauth', 'imap-urlauth-login': 'imap-urlauth-login', 'imap-urlauth-worker': 'imap-urlauth-worker',
  indexer: 'indexer', 'indexer-worker': 'indexer-worker', lmtp: 'lmtp', log: 'log', managesieve: 'managesieve',
  'managesieve-login': 'managesieve-login', stats: 'stats'
}

const MODULEDIR = '/usr/lib/dovecot/modules'
// The plugin of the dovecot-flatcurve package (optional full-text search).
const FLATCURVE = 'lib21_fts_flatcurve_plugin.so'

// Copies every Dovecot file that holds MODULEDIR into s.bin with the path
// replaced by a same-length link. Returns the names it patched.
function patchBinaries(s) {
  const link = path.join(s.sockets, 'modules')
  if (link.length !== MODULEDIR.length) die(`LOCALMAIL_SOCKETS must be ${MODULEDIR.length - 8} characters long (like /tmp/bmlm-abc123), not ${s.sockets}.`)
  fs.rmSync(link, { force: true })
  fs.symlinkSync(path.join(s.lib, 'modules'), link)
  const from = Buffer.from(MODULEDIR)
  const to = Buffer.from(link)
  const files = [path.join(s.root, 'usr/bin/doveconf'), path.join(s.root, 'usr/sbin/dovecot'),
    ...fs.readdirSync(s.lib).map(f => path.join(s.lib, f)).filter(f => fs.lstatSync(f).isFile())]
  s.patched = new Set()
  for (const f of files) {
    const data = fs.readFileSync(f)
    let at = data.indexOf(from)
    if (at < 0) continue
    for (; at >= 0; at = data.indexOf(from, at + 1)) to.copy(data, at)
    const name = path.basename(f)
    fs.writeFileSync(path.join(s.bin, name), data, { mode: 0o755 })
    s.patched.add(name)
  }
  // Libraries are loaded by their soname (libdovecot.so.0).
  for (const name of s.patched) {
    const m = /^(lib.+\.so\.\d+)\.\d+\.\d+$/.exec(name)
    if (m) {
      fs.rmSync(path.join(s.bin, m[1]), { force: true })
      fs.symlinkSync(name, path.join(s.bin, m[1]))
    }
  }
  if (!s.patched.has('doveconf') || !s.patched.has('config')) die('doveconf or config does not hold the modules path; is this Dovecot 2.4.1?')
}

// A Dovecot executable: the patched copy when there is one.
const libexec = (s, name) => path.join(s.patched.has(name) ? s.bin : s.lib, name)

function users(s) {
  const fixtures = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'config.json'), 'utf8')).users
  const lines = []
  for (const email of [...Object.keys(fixtures), PROBE_USER]) {
    const pw = email === PROBE_USER ? PROBE_PASSWORD : LOCAL_PASSWORDS[email]
    if (!pw) continue
    const hash = sh('openssl', ['passwd', '-6', pw]).stdout.trim()
    const domain = email.split('@')[1]
    // Sieve scripts live outside the Maildir: <domain>/sieve/<user>/ (deploy snippet).
    fs.mkdirSync(path.join(s.vmail, domain, 'sieve'), { recursive: true, mode: 0o700 })
    lines.push(`${email}:{SHA512-CRYPT}${hash}:${s.me.uid}:${s.me.gid}::${path.join(s.vmail, domain)}::`)
  }
  fs.writeFileSync(path.join(s.etc, 'users'), lines.join('\n') + '\n', { mode: 0o600 })
}

// The deploy snippets with local paths, ports and socket owner.
function snippets(s) {
  const dir = path.join(DEPLOY, 'dovecot/boomail.d')
  const out = path.join(s.etc, 'boomail.d')
  fs.mkdirSync(out, { recursive: true })
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.conf')).sort()) {
    let t = fs.readFileSync(path.join(dir, f), 'utf8')
    // The optional full-text search snippet needs the dovecot-flatcurve package.
    // Without its plugin in LOCALMAIL_ROOT, leave the snippet out.
    if (/^\s*fts_flatcurve = yes$/m.test(t) && !fs.existsSync(path.join(s.lib, 'modules', FLATCURVE))) {
      console.log(`localmail: leaving out ${f}: no ${FLATCURVE} in LOCALMAIL_ROOT (unpack dovecot-flatcurve there)`)
      continue
    }
    t = t.replaceAll('/var/spool/vmail', s.vmail)
      .replaceAll('/etc/dovecot/sieve/', path.join(s.run, 'sieve') + '/')
      .replaceAll('/var/spool/postfix/private/dovecot-lmtp', path.join(s.sockets, 'dovecot-lmtp'))
      .replace(/port = 4190\b/g, `port = ${PORTS.sieve}`)
      .replace(/^(\s*user = )(postfix|dovecot)$/gm, `$1${s.me.username}`)
      .replace(/^(\s*default_login_user = )dovecot$/m, `$1${s.me.username}`)
      .replace(/^(\s*chroot = )login$/gm, '$1')
      .replace(/^(\s*group = )postfix$/m, `$1${s.group}`)
    fs.writeFileSync(path.join(out, f), `# Generated from deploy/dovecot/boomail.d/${f} by tools/localmail.\n${t}`)
  }
  const before = path.join(s.run, 'sieve/before.d')
  fs.mkdirSync(before, { recursive: true })
  for (const f of fs.readdirSync(path.join(DEPLOY, 'dovecot/sieve/before.d'))) {
    fs.copyFileSync(path.join(DEPLOY, 'dovecot/sieve/before.d', f), path.join(before, f))
  }
}

function dovecotConf(s) {
  const exe = name => name.split(' ').map((x, i) => (i ? x : libexec(s, x))).join(' ')
  const services = Object.entries(SERVICES).map(([name, bin]) => {
    const e = exe(bin)
    const extra = name.endsWith('-login') || name === 'anvil' ? '\n  chroot =' : ''
    return `service ${name} {\n  executable = ${e}${extra}\n}`
  })
  services.push(`service config {\n  executable = ${libexec(s, 'config')}\n}`)
  services.push(`service health-check {\n  executable = ${libexec(s, 'script')} -p ${path.join(s.lib, 'health-check.sh')}\n}`)
  const conf = `# Generated by tools/localmail/localmail.js. Local test servers, not for production.
dovecot_config_version = 2.4.1
dovecot_storage_version = 2.4.0

base_dir = ${s.sockets}
state_dir = ${path.join(s.run, 'state')}
log_path = ${path.join(s.log, 'dovecot.log')}
instance_name = boomail-localmail
default_internal_user = ${s.me.username}
default_internal_group = ${s.group}
default_login_user = ${s.me.username}
mail_plugin_dir = ${path.join(s.lib, 'modules')}
import_environment {
  LD_LIBRARY_PATH = ${libPath(s)}
  TZ = UTC
}

listen = 127.0.0.1
protocols {
  imap = yes
}
ssl = no
auth_allow_cleartext = yes
auth_mechanisms = plain login

service imap-login {
  inet_listener imap {
    listen = 127.0.0.1
    port = ${PORTS.imap}
  }
  inet_listener imaps {
    port = 0
  }
}

# Postfix SASL (smtpd_sasl_type = dovecot).
service auth {
  unix_listener auth-postfix {
    mode = 0600
  }
}

# Same mail layout as the server: Maildir++ under vmail/<domain>/<user>,
# "." separator, no namespace prefix.
namespace inbox {
  inbox = yes
  separator = .
}

passdb passwd-file {
  passwd_file_path = ${path.join(s.etc, 'users')}
}
userdb passwd-file {
  passwd_file_path = ${path.join(s.etc, 'users')}
  fields {
    mail_driver = maildir
    mail_path = ${s.vmail}/%{user | domain}/%{user | username}
  }
}

${services.join('\n')}

!include ${path.join(s.etc, 'boomail.d')}/*.conf

# The server keeps Dovecot's default of 10 connections per user and IP. Every
# boomail session comes from 127.0.0.1, and the Playwright suite signs in
# again for every test, so the local server allows more (LOCALMAIL_USERIP_LIMIT,
# default 100; set 10 to match the server).
protocol imap {
  mail_max_userip_connections = ${Number(env.LOCALMAIL_USERIP_LIMIT || 100)}
}

# doveconf checks mail_plugins in a protocol block against the built-in
# plugin dir unless the block sets it too.
protocol lmtp {
  mail_plugin_dir = ${path.join(s.lib, 'modules')}
}
`
  fs.writeFileSync(s.conf, conf)
}

function writeConfig(s) {
  for (const d of [s.run, s.etc, s.bin, s.vmail, s.log, path.join(s.run, 'state')]) fs.mkdirSync(d, { recursive: true })
  fs.mkdirSync(s.sockets, { recursive: true, mode: 0o700 })
  patchBinaries(s)
  users(s)
  snippets(s)
  dovecotConf(s)
  const check = sh(path.join(s.bin, 'doveconf'), ['-c', s.conf, '-n'], { env: dovecotEnv(s), allowFail: true })
  if (check.status !== 0) die(`doveconf rejects the config:\n${check.stderr}`)
}

// -- processes ----------------------------------------------------------------------

const pidFile = (s, name) => path.join(name === 'dovecot' ? s.sockets : s.run, name === 'dovecot' ? 'master.pid' : `${name}.pid`)

function running(s, name) {
  try {
    const pid = Number(fs.readFileSync(pidFile(s, name), 'utf8').trim())
    process.kill(pid, 0)
    return pid
  } catch {
    return 0
  }
}

function waitPort(port, ms = 10000) {
  const end = Date.now() + ms
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const c = net.connect({ host: '127.0.0.1', port }, () => {
        c.destroy()
        resolve()
      })
      c.on('error', () => {
        if (Date.now() > end) reject(new Error(`port ${port} did not open`))
        else setTimeout(tryOnce, 100)
      })
    }
    tryOnce()
  })
}

async function startDovecot(s, { fg = false } = {}) {
  if (running(s, 'dovecot')) return console.log('dovecot: already running')
  const args = ['-c', s.conf, '-F', s.patched.has('dovecot') ? path.join(s.bin, 'dovecot') : path.join(s.root, 'usr/sbin/dovecot'), '-c', s.conf]
  if (fg) {
    console.log(`dovecot: foreground, IMAP 127.0.0.1:${PORTS.imap}, ManageSieve 127.0.0.1:${PORTS.sieve}. Ctrl-C stops it.`)
    spawnSync(path.join(s.bin, 'doveconf'), [...args, '-F'], { env: dovecotEnv(s), stdio: 'inherit' })
    return
  }
  // Without -F the master forks into the background and writes master.pid.
  const r = spawnSync(path.join(s.bin, 'doveconf'), args, { env: dovecotEnv(s), stdio: 'ignore' })
  if (r.status !== 0) die(`dovecot did not start; see ${path.join(s.log, 'dovecot.log')}`)
  await waitPort(PORTS.imap)
  await waitPort(PORTS.sieve)
  console.log(`dovecot: IMAP 127.0.0.1:${PORTS.imap}, ManageSieve 127.0.0.1:${PORTS.sieve}, LMTP ${path.join(s.sockets, 'dovecot-lmtp')}`)
}

function stopPid(s, name) {
  const pid = running(s, name)
  if (!pid) return false
  process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 50 && running(s, name); i++) spawnSync('sleep', ['0.1'])
  return true
}

// -- commands ------------------------------------------------------------------------------

function printEnv(s, smtpMode) {
  const lines = {
    BOOMAIL_BACKEND: 'real',
    NUXT_MAIL_IMAP_HOST: '127.0.0.1',
    NUXT_MAIL_IMAP_PORT: PORTS.imap,
    NUXT_MAIL_SMTP_HOST: '127.0.0.1',
    NUXT_MAIL_SMTP_PORT: PORTS.smtp,
    NUXT_MAIL_SMTP_STARTTLS: 'false',
    NUXT_MAIL_SIEVE_HOST: '127.0.0.1',
    NUXT_MAIL_SIEVE_PORT: PORTS.sieve,
    BOOMAIL_LOCALMAIL_SMTP: smtpMode || 'unknown',
    BOOMAIL_E2E_PASSWORD: LOCAL_PASSWORDS['test@example.com'],
    BOOMAIL_E2E_FILTERS_PASSWORD: LOCAL_PASSWORDS['ann@example.com'],
    BOOMAIL_E2E_COMPOSE_PASSWORD: LOCAL_PASSWORDS['jo@example.com'],
    BOOMAIL_E2E_READER_PASSWORD: LOCAL_PASSWORDS['jo@example.com'],
    BOOMAIL_E2E_LIST_PASSWORD: LOCAL_PASSWORDS['jo@example.com'],
    BOOMAIL_E2E_HAND_PASSWORD: LOCAL_PASSWORDS['jo@example.com'],
    BOOMAIL_LOCAL_USER: 'test@example.com',
    BOOMAIL_LOCAL_PASSWORD: LOCAL_PASSWORDS['test@example.com']
  }
  for (const [k, v] of Object.entries(lines)) console.log(`export ${k}=${JSON.stringify(String(v))}`)
}

async function main() {
  const [cmd = 'help', ...rest] = process.argv.slice(2)
  const flags = new Set(rest)
  if (cmd === 'help' || cmd === '--help') {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 20).map(l => l.replace(/^\/\/ ?/, '')).join('\n'))
    return
  }
  const s = settings()
  const ctx = { s, PORTS, dovecotEnv, sh, die, waitPort, running, stopPid }
  if (cmd === 'conf') {
    writeConfig(s)
    console.log(`config: ${s.conf}`)
  } else if (cmd === 'start') {
    writeConfig(s)
    if (flags.has('--fg')) return startDovecot(s, { fg: true })
    await startDovecot(s)
    const mode = flags.has('--no-postfix') ? 'none' : await postfixStart(ctx)
    fs.writeFileSync(path.join(s.run, 'smtp-mode'), mode)
    if (!flags.has('--no-seed') && !fs.existsSync(path.join(s.run, 'seeded'))) {
      await seed(ctx, { users: LOCAL_PASSWORDS, probePassword: PROBE_PASSWORD })
      fs.writeFileSync(path.join(s.run, 'seeded'), new Date().toISOString())
    }
    console.log(`run dir: ${s.run}\nlogs: ${s.log}\nenv: node tools/localmail/localmail.js env`)
  } else if (cmd === 'seed' && rest[0] === '--bulk') {
    // seed --bulk <folder> <n> [user]: n varied messages in one folder (default user test@example.com).
    const [, folder, n, user = 'test@example.com'] = rest
    if (!folder || !Number(n)) die('usage: seed --bulk <folder> <n> [user]')
    await bulk(ctx, { user, password: LOCAL_PASSWORDS[user], folder, n: Number(n) })
  } else if (cmd === 'seed') {
    await seed(ctx, { users: LOCAL_PASSWORDS, probePassword: PROBE_PASSWORD })
    fs.writeFileSync(path.join(s.run, 'seeded'), new Date().toISOString())
  } else if (cmd === 'stop') {
    await postfixStop(ctx)
    console.log(stopPid(s, 'dovecot') ? 'dovecot: stopped' : 'dovecot: not running')
  } else if (cmd === 'status') {
    console.log(`dovecot: ${running(s, 'dovecot') ? 'running' : 'stopped'}`)
    console.log(`smtp: ${postfixRunning(ctx) || 'stopped'}`)
  } else if (cmd === 'reset') {
    await postfixStop(ctx)
    stopPid(s, 'dovecot')
    fs.rmSync(s.run, { recursive: true, force: true })
    fs.rmSync(s.sockets, { recursive: true, force: true })
    console.log(`removed ${s.run} and ${s.sockets}`)
  } else if (cmd === 'who') {
    // doveadm also looks for /usr/bin/doveconf, so it runs under our doveconf like dovecot.
    if (!running(s, 'dovecot')) die('dovecot is not running')
    const r = sh(path.join(s.bin, 'doveconf'), ['-c', s.conf, '-F', path.join(s.root, 'usr/bin/doveadm'), 'who', '-1'], { env: dovecotEnv(s) })
    const counts = {}
    for (const line of r.stdout.split('\n').slice(1)) {
      const [user, service] = line.trim().split(/\s+/)
      if (!user || !service) continue
      counts[user] ??= {}
      counts[user][service] = (counts[user][service] || 0) + 1
    }
    console.log(JSON.stringify(counts))
  } else if (cmd === 'env') {
    let mode = ''
    try {
      mode = fs.readFileSync(path.join(s.run, 'smtp-mode'), 'utf8')
    } catch {
      // not started
    }
    printEnv(s, mode)
  } else {
    die(`unknown command ${cmd}. Try: start, stop, status, seed, reset, env, conf`)
  }
}

main().catch(e => die(e.stack || e.message))
