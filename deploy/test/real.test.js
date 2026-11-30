// The optional sender ownership steps against the real programs, unpacked
// from their Debian packages and run as the current user (no root, nothing
// installed). Skipped when the programs are absent:
//
//   LOCALMAIL_ROOT        holds usr/sbin/postconf and usr/sbin/postmap (Postfix 3.10;
//                         see tools/localmail)
//   BOOMAIL_RSPAMD_ROOT   holds usr/bin/rspamd, rspamadm, rspamc (rspamd 3.12.1,
//                         the server's version) and the libraries they need
//
// Postfix itself does not run without root (see tools/localmail/postfix.js),
// so the Postfix half runs stage.sh and check.sh with the real postconf and
// postmap: the master.cf edits, their rollback, and the owner map lookups.
// The rspamd half runs a real rspamd with the server's actions.conf
// (reject = null) and drives its milter proxy the way Postfix does
// (deploy/test/milter.js): a forged From is refused at the end of the message,
// outbound mail gets no X-Spam header, inbound mail still does. The
// safe-senders half gives rspamd a small DNS server (deploy/test/dns.js) with
// SPF and DMARC records, and checks the X-Boomail-DMARC header it sets.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { DEPLOY, writeShims, makeTree } from './helpers.js'
import { milterSend } from './milter.js'
import { dnsServer } from './dns.js'

const STAGE = path.join(DEPLOY, 'stage.sh')
const CHECK = path.join(DEPLOY, 'check.sh')
const PF = process.env.LOCALMAIL_ROOT && path.resolve(process.env.LOCALMAIL_ROOT)
const RS = process.env.BOOMAIL_RSPAMD_ROOT && path.resolve(process.env.BOOMAIL_RSPAMD_ROOT)
const hasPostfix = !!PF && fs.existsSync(path.join(PF, 'usr/sbin/postconf')) && fs.existsSync(path.join(PF, 'usr/sbin/postmap'))
const hasRspamd = !!RS && fs.existsSync(path.join(RS, 'usr/bin/rspamd'))

function wrapper(bin, name, body) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "$SHIM_STATE/calls.log"\n${body}\n`, { mode: 0o755 })
}

function setup(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const t = { tmp, root: path.join(tmp, 'root'), bin: path.join(tmp, 'bin'), state: path.join(tmp, 'state') }
  for (const d of [t.root, t.bin, t.state]) fs.mkdirSync(d)
  writeShims(t.bin)
  makeTree(t.root)
  t.env = (extra = {}) => ({ PATH: `${t.bin}:${process.env.PATH}`, HOME: process.env.HOME, BOOMAIL_STAGE_ROOT: t.root,
    BOOMAIL_STAGE_WAIT: '0', SHIM_STATE: t.state, SHIM_FAIL: '', ...extra })
  t.run = (script, args, extra) => {
    const r = spawnSync('bash', [script, ...args], { env: t.env(extra), encoding: 'utf8', timeout: 120000 })
    return { status: r.status, out: r.stdout + r.stderr }
  }
  return t
}

const VALIAS = `# test aliases
alias@example.com    ann@example.com
chain1@example.com   chain2@example.org
chain2@example.org   chain3@example.org
chain3@example.org   chain4@example.org
chain4@example.org   ann@example.com
chain5@example.com   chain1@example.com
@catch.example.net   ann@example.com
multi@example.com    bob@example.com, ann@example.com
multi2@example.com   bob@example.com, alias@example.com
`

describe.skipIf(!hasPostfix)('sender-check with the real postconf and postmap (skipped: set LOCALMAIL_ROOT)', () => {
  let t, conf
  beforeAll(() => {
    t = setup('boomail-real-pf-')
    conf = path.join(t.root, 'etc/postfix')
    const lib = `${PF}/usr/lib/postfix:${PF}/usr/lib/x86_64-linux-gnu`
    for (const name of ['postconf', 'postmap']) wrapper(t.bin, name, `LD_LIBRARY_PATH=${lib} exec ${PF}/usr/sbin/${name} "$@"`)
    const group = spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim()
    fs.writeFileSync(path.join(conf, 'main.cf'), [
      'compatibility_level = 3.6', `config_directory = ${conf}`,
      `daemon_directory = ${PF}/usr/lib/postfix/sbin`, `shlib_directory = ${PF}/usr/lib/postfix`, `meta_directory = ${PF}/etc/postfix`,
      'mail_owner = nobody', `setgid_group = ${group}`, 'default_privs = daemon',
      'smtpd_sender_restrictions = permit_mynetworks, reject_unknown_address', ''].join('\n'))
  })
  afterAll(() => { if (t) fs.rmSync(t.tmp, { recursive: true, force: true }) })

  const pc = (...args) => spawnSync(path.join(t.bin, 'postconf'), ['-c', conf, ...args], { env: t.env(), encoding: 'utf8' }).stdout

  it('edits 587 and smtps in both modes and rolls back to the same services', () => {
    const before = pc('-M', '587/inet', 'smtps/inet')
    let r = t.run(STAGE, ['sender-check'])
    expect(r.status, r.out).toBe(0)
    expect(pc('-P', '587/inet/smtpd_sender_restrictions')).toBe('587/inet/smtpd_sender_restrictions = ' +
      'warn_if_reject,reject_authenticated_sender_login_mismatch,permit_mynetworks,reject_unknown_address\n')
    r = t.run(STAGE, ['sender-check', '--enforce'])
    expect(r.status, r.out).toBe(0)
    expect(pc('-P', 'smtps/inet/smtpd_sender_restrictions')).toBe('smtps/inet/smtpd_sender_restrictions = ' +
      'reject_authenticated_sender_login_mismatch,permit_mynetworks,reject_unknown_address\n')
    const map = fs.readFileSync(path.join(DEPLOY, 'postfix/master.cf.boomail'), 'utf8').match(/-o smtpd_sender_login_maps=(\S+)/)[1]
    expect(pc('-P', 'smtps/inet/smtpd_sender_login_maps')).toBe(`smtps/inet/smtpd_sender_login_maps = ${map}\n`)
    // Every other override stays.
    expect(pc('-P', '587/inet')).toContain('587/inet/smtpd_tls_security_level = encrypt')
    r = t.run(CHECK, ['sender-check'])
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('  mode: enforce')
    r = t.run(STAGE, ['rollback', 'sender-check'])
    expect(r.status, r.out).toBe(0)
    expect(pc('-M', '587/inet', 'smtps/inet')).toBe(before)
    expect(pc('-P', '587/inet/smtpd_sender_restrictions')).toBe('')
  })

  it('the shared owner map resolves aliases, chains up to 4 hops and catch-alls, and stops at 5', () => {
    const dir = path.join(t.tmp, 'maps')
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'valias.txt'), VALIAS)
    for (const f of ['boomail-sender-self.regexp', 'boomail-sender-domain.regexp']) fs.copyFileSync(path.join(DEPLOY, 'postfix', f), path.join(dir, f))
    const q = (...args) => spawnSync(path.join(t.bin, 'postmap'), ['-c', conf, ...args], { env: t.env(), encoding: 'utf8' })
    expect(q(`hash:${dir}/valias.txt`).status).toBe(0)
    const map = fs.readFileSync(path.join(DEPLOY, 'postfix/master.cf.boomail'), 'utf8').match(/-o smtpd_sender_login_maps=(\S+)/)[1]
      .replaceAll('/var/www/etc/postfix/', `${dir}/`).replaceAll('/etc/postfix/', `${dir}/`)
    const owners = addr => q('-q', addr, map).stdout.split(',').map(s => s.trim()).filter(Boolean)
    expect(owners('ann@example.com')).toContain('ann@example.com')
    expect(owners('alias@example.com')).toContain('ann@example.com')
    expect(owners('chain1@example.com')).toContain('ann@example.com')
    expect(owners('x@catch.example.net')).toContain('ann@example.com')
    expect(owners('chain5@example.com')).not.toContain('ann@example.com')
    expect(owners('multi@example.com')).toContain('ann@example.com')
    // Postfix does not follow a hop that lists several addresses (rspamd's From check does).
    expect(owners('multi2@example.com')).not.toContain('ann@example.com')
  })
})

// -- rspamd ---------------------------------------------------------------------------------

function freePort() {
  return new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function waitFor(fn, ms, what) {
  const end = Date.now() + ms
  for (;;) {
    if (await fn()) return
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(250)
  }
}

// A real rspamd under t.root/etc/rspamd: the package's config, the server's
// actions.conf (makeTree wrote it), test-only listeners and scoring rules, and
// DNS from dnsPort (none when 0). stage(t) runs the stage.sh steps first, with
// the real rspamadm configtest as their gate; after the start, systemctl reload
// rspamd sends SIGHUP, as the unit's ExecReload does, and waits for new workers.
async function rspamdUp(t, { dnsPort = 0, stage = () => {} } = {}) {
  const r = { conf: path.join(t.root, 'etc/rspamd') }
  const lib = `${RS}/usr/lib/rspamd:${RS}/usr/lib/x86_64-linux-gnu`
  const run = path.join(t.tmp, 'rspamd')
  for (const d of ['db', 'run', 'log']) fs.mkdirSync(path.join(run, d), { recursive: true })
  r.log = path.join(run, 'log/rspamd.log')
  r.logFrom = offset => { try { return fs.readFileSync(r.log, 'utf8').slice(offset) } catch { return '' } }
  r.logSize = () => { try { return fs.statSync(r.log).size } catch { return 0 } }
  fs.cpSync(path.join(RS, 'etc/rspamd'), r.conf, { recursive: true, force: false, errorOnExist: false })
  r.ports = { proxy: await freePort(), normal: await freePort(), controller: await freePort(), fuzzy: await freePort() }
  const o = (f, text) => fs.writeFileSync(path.join(r.conf, 'override.d', f), text)
  o('worker-normal.inc', `bind_socket = "127.0.0.1:${r.ports.normal}"; count = 1;\n`)
  o('worker-controller.inc', `bind_socket = "127.0.0.1:${r.ports.controller}"; count = 1;\n`)
  o('worker-fuzzy.inc', `bind_socket = "127.0.0.1:${r.ports.fuzzy}"; count = -1;\n`)
  // As on the server: a milter proxy in front of the normal worker.
  o('worker-proxy.inc', `bind_socket = "127.0.0.1:${r.ports.proxy}"; milter = yes; timeout = 60s; count = 1;
spam_header = "X-Spam"; reject_message = "Spam message rejected"; discard_on_reject = false; quarantine_on_reject = false;
upstream "local" { default = yes; hosts = "127.0.0.1:${r.ports.normal}"; }\n`)
  // DNS from the test's server, or none (no network in tests), and a quick map check,
  // so a valias.txt edit shows within seconds.
  fs.writeFileSync(path.join(r.conf, 'local.d/options.inc'),
    `dns { nameserver = ["127.0.0.1:${dnsPort || 1}"]; timeout = 0.2s; retransmits = 1; }\nmap_watch_interval = 2s;\n`)
  fs.writeFileSync(path.join(r.conf, 'local.d/logging.inc'), 'type = "file"; filename = "$LOGDIR/rspamd.log"; level = "info";\n')
  // hfilter scores DNS failures; without it the test scores below are exact.
  fs.writeFileSync(path.join(r.conf, 'local.d/hfilter.conf'), 'enabled = false;\n')
  // Test-only rules that score a message by a header, to reach the add_header and greylist actions.
  fs.writeFileSync(path.join(r.conf, 'lua.local.d/test-score.lua'), `
rspamd_config:register_symbol({ name = 'TEST_SPAMMY', score = 7.0, group = 'test', callback = function(task)
  if task:get_header('X-Test-Score') == 'spammy' then task:insert_result('TEST_SPAMMY', 1.0) end end })
rspamd_config:register_symbol({ name = 'TEST_GREY', score = 4.5, group = 'test', callback = function(task)
  if task:get_header('X-Test-Score') == 'grey' then task:insert_result('TEST_GREY', 1.0) end end })
`)
  const S = `${RS}/usr/share/rspamd`
  const vars = [`--var=CONFDIR=${r.conf}`, `--var=LOCAL_CONFDIR=${r.conf}`, `--var=RULESDIR=${S}/rules`, `--var=LUALIBDIR=${S}/lualib`,
    `--var=PLUGINSDIR=${S}/plugins`, `--var=SHAREDIR=${S}`, `--var=WWWDIR=${S}/www`, `--var=DBDIR=${run}/db`,
    `--var=RUNDIR=${run}/run`, `--var=LOGDIR=${run}/log`]
  const pidFile = path.join(run, 'run/main.pid')
  // The real rspamadm and rspamc for stage.sh and check.sh.
  wrapper(t.bin, 'rspamadm', `cmd=$1; shift; LD_LIBRARY_PATH=${lib} exec ${RS}/usr/bin/rspamadm ${vars.join(' ')} "$cmd" -c ${r.conf}/rspamd.conf "$@"`)
  wrapper(t.bin, 'rspamc', `LD_LIBRARY_PATH=${lib} exec ${RS}/usr/bin/rspamc "$@"`)
  const hup = `if [ "$*" = "reload rspamd" ]; then
  n=$(grep -c 'workers spawning has been finished' ${r.log}); kill -HUP "$(cat ${pidFile})" || exit 1
  for i in $(seq 120); do [ "$(grep -c 'workers spawning has been finished' ${r.log})" -gt "$n" ] && { sleep 2; exit 0; }; sleep 0.25; done; exit 1
fi
true`
  // rspamd is not running yet, so the steps' reloads have nothing to signal.
  wrapper(t.bin, 'systemctl', 'true')
  stage(t)
  wrapper(t.bin, 'systemctl', hup)

  r.child = spawn(`${RS}/usr/bin/rspamd`, ['-f', ...vars, '-c', `${r.conf}/rspamd.conf`], {
    env: { ...process.env, LD_LIBRARY_PATH: lib }, stdio: ['ignore', 'ignore', 'ignore'] })
  fs.writeFileSync(pidFile, String(r.child.pid))
  await waitFor(() => r.logFrom(0).includes('workers spawning has been finished') ||
    /rspamd_proxy process \d+ \(0\); listen/.test(r.logFrom(0)), 60000, 'rspamd to start')
  await waitFor(() => new Promise(res => { const c = net.connect(r.ports.proxy, '127.0.0.1', () => { c.destroy(); res(true) }); c.on('error', () => res(false)) }), 30000, 'the milter port')
  await sleep(1500)
  r.stop = async () => {
    if (r.child && r.child.exitCode === null) {
      r.child.kill('SIGTERM')
      await new Promise(res => { r.child.on('exit', res); setTimeout(res, 20000) })
    }
  }
  return r
}

describe.skipIf(!hasRspamd)('from-check and outbound with the real rspamd 3.12.1 (skipped: set BOOMAIL_RSPAMD_ROOT)', () => {
  let t, conf, ports, rs
  const logFrom = offset => rs.logFrom(offset)
  const logSize = () => rs.logSize()

  beforeAll(async () => {
    t = setup('boomail-real-rs-')
    fs.writeFileSync(path.join(t.root, 'var/www/etc/postfix/valias.txt'), VALIAS)
    // stage.sh installs the rule (enforce) and the outbound settings, with the real configtest as its gate.
    rs = await rspamdUp(t, {
      stage: () => {
        for (const args of [['from-check', '--enforce'], ['outbound']]) {
          const r = t.run(STAGE, args)
          expect(r.status, r.out).toBe(0)
          expect(r.out).toMatch(/\+ rspamadm configtest\n(.*\n)*?syntax OK/)
        }
      }
    })
    conf = rs.conf
    ports = rs.ports
  }, 120000)

  afterAll(async () => {
    if (rs) await rs.stop()
    if (t) fs.rmSync(t.tmp, { recursive: true, force: true })
  }, 30000)

  // One message through the milter, as Postfix sends it.
  const send = ({ user = '', from, ip = '192.0.2.10', score = '' }) => {
    const headers = [['From', from], ['To', 'someone@example.org'], ['Subject', 'test'], ['Message-ID', `<${Math.random()}@example.com>`],
      ['Date', 'Mon, 16 Nov 2026 10:00:00 +0000']]
    if (score) headers.push(['X-Test-Score', score])
    return milterSend(ports.proxy, { ip, user, from: user || 'sender@example.net', rcpt: 'someone@example.org', headers, body: 'hello\n' })
  }
  const xspam = r => r.headers.some(([n]) => n === 'X-Spam')

  it('refuses a From the login does not own, with the SMTP reply Postfix passes on, although reject = null', async () => {
    expect(fs.readFileSync(path.join(conf, 'local.d/actions.conf'), 'utf8')).toBe('reject = null;\nadd_header = 6;\ngreylist = 4;\n')
    const r = await send({ user: 'ann@example.com', from: 'Bob <bob@example.com>' })
    expect(r).toMatchObject({ action: 'reply', text: '554 5.7.1 From <bob@example.com> is not owned by ann@example.com' })
    // Also for a message that scores high before the check would run.
    expect((await send({ user: 'ann@example.com', from: 'bob@example.com', score: 'spammy' })).text).toMatch(/^554 5\.7\.1 From <bob@example\.com>/)
    // Every From address must be owned.
    expect((await send({ user: 'ann@example.com', from: 'ann@example.com, bob@example.com' })).text).toMatch(/^554 5\.7\.1 From <bob@example\.com>/)
    expect((await send({ user: 'ann@example.com', from: 'chain5@example.com' })).text).toMatch(/^554 5\.7\.1 From <chain5@example\.com>/)
  }, 60000)

  it('accepts the addresses the login owns: itself, aliases, chains of 4, catch-all, list hops, any case', async () => {
    for (const from of ['ann@example.com', 'Ann <ANN@Example.COM>', 'alias@example.com', 'chain1@example.com', 'chain4@example.org',
      'anyone@catch.example.net', 'multi@example.com', 'multi2@example.com']) {
      const r = await send({ user: 'ann@example.com', from })
      expect(r.action, from).toBe('accept')
    }
  }, 60000)

  it('leaves mail without a login alone, and scores inbound mail as before', async () => {
    // Inbound: the add_header action still adds X-Spam: Yes, and the From is not checked.
    let r = await send({ from: 'bob@example.com', score: 'spammy' })
    expect(r.action).toBe('accept')
    expect(xspam(r)).toBe(true)
    // The greylist action: with the greylist module off (no Redis) the proxy just accepts.
    r = await send({ from: 'bob@example.com', score: 'grey' })
    expect(r).toMatchObject({ action: 'accept', headers: [] })
    // Loopback without a login (SquirrelMail on port 25, the sendmail command): not scored, not checked.
    r = await send({ from: 'bob@example.com', ip: '127.0.0.1', score: 'spammy' })
    expect(r).toMatchObject({ action: 'accept', headers: [] })
    // A logged-in user's mail is not scored either: no X-Spam on a message that would get one inbound.
    r = await send({ user: 'ann@example.com', from: 'ann@example.com', score: 'spammy' })
    expect(r).toMatchObject({ action: 'accept', headers: [] })
  }, 60000)

  it('check.sh passes against the running rspamd in enforce mode', () => {
    const r = t.run(CHECK, ['from-check', 'outbound'], { BOOMAIL_RSPAMD_HOST: `127.0.0.1:${ports.normal}` })
    expect(r.status, r.out).toBe(0)
    for (const ok of ['  mode: enforce', 'ok: the running rspamd rejects it: From <addr> is not owned by <login>',
      'ok: mail from a logged-in user is not spam-scored', 'ok: mail from loopback is not spam-scored', 'ok: inbound mail is still scored']) {
      expect(r.out).toContain(ok)
    }
  }, 60000)

  it('reads valias.txt edits without a restart', async () => {
    expect((await send({ user: 'ann@example.com', from: 'new@example.com' })).action).toBe('reply')
    fs.appendFileSync(path.join(t.root, 'var/www/etc/postfix/valias.txt'), 'new@example.com ann@example.com\n')
    await waitFor(async () => (await send({ user: 'ann@example.com', from: 'new@example.com' })).action === 'accept', 30000, 'the map reload')
  }, 60000)

  it('log-only (stage.sh from-check --log-only, a real reload) logs and lets the message through', async () => {
    const offset = logSize()
    const r = t.run(STAGE, ['from-check', '--log-only'])
    expect(r.status, r.out).toBe(0)
    const m = await send({ user: 'ann@example.com', from: 'bob@example.com' })
    expect(m).toMatchObject({ action: 'accept', headers: [] })
    await waitFor(() => logFrom(offset).includes('boomail_from: From <bob@example.com> is not owned by <ann@example.com> (log-only: not rejected)'), 10000, 'the log line')
    const c = t.run(CHECK, ['from-check'], { BOOMAIL_RSPAMD_HOST: `127.0.0.1:${ports.normal}` })
    expect(c.status, c.out).toBe(0)
    expect(c.out).toContain('ok: the running rspamd flags a From the login does not own (log-only)')
  }, 90000)

  it('rollback from-check and outbound: the From is no longer checked and outbound mail is scored again', async () => {
    for (const s of ['from-check', 'outbound']) {
      const r = t.run(STAGE, ['rollback', s])
      expect(r.status, r.out).toBe(0)
    }
    expect(fs.existsSync(path.join(conf, 'local.d/settings.conf'))).toBe(false)
    const r = await send({ user: 'ann@example.com', from: 'bob@example.com', score: 'spammy' })
    expect(r.action).toBe('accept')
    expect(xspam(r)).toBe(true)
  }, 90000)
})

describe.skipIf(!hasRspamd)('safe-senders: the DMARC header with the real rspamd 3.12.1 (skipped: set BOOMAIL_RSPAMD_ROOT)', () => {
  let t, rs, dns
  // SPF fails for every domain but pass.example.com, which allows the test client.
  const policy = p => ({ spf: ['v=spf1 -all'], dmarc: [`v=DMARC1; p=${p}`] })
  const DOMAINS = { 'reject.example.com': policy('reject'), 'quarantine.example.com': policy('quarantine'), 'none.example.com': policy('none'),
    'pass.example.com': { spf: ['v=spf1 ip4:192.0.2.10 -all'], dmarc: ['v=DMARC1; p=reject'] } }

  beforeAll(async () => {
    const records = {}
    for (const [d, r] of Object.entries(DOMAINS)) { records[d] = r.spf; records[`_dmarc.${d}`] = r.dmarc }
    dns = await dnsServer(records)
    t = setup('boomail-real-safe-')
    // Cutover steps 4 and 5, as safe-senders needs them; Dovecot's side runs on stand-ins here.
    const w = (p, text) => { fs.mkdirSync(path.dirname(path.join(t.root, p)), { recursive: true }); fs.writeFileSync(path.join(t.root, p), text) }
    w('etc/dovecot/dovecot.conf', `${fs.readFileSync(path.join(t.root, 'etc/dovecot/dovecot.conf'), 'utf8')}\n# boomail: begin\n!include_try ${t.root}/etc/dovecot/boomail.d/*.conf\n# boomail: end\n`)
    w('etc/dovecot/boomail.d/60-boomail-lmtp-sieve.conf', fs.readFileSync(path.join(DEPLOY, 'dovecot/boomail.d/60-boomail-lmtp-sieve.conf'), 'utf8'))
    w('etc/dovecot/sieve/before.d/10-spam.sieve', fs.readFileSync(path.join(DEPLOY, 'dovecot/sieve/before.d/10-spam.sieve'), 'utf8'))
    rs = await rspamdUp(t, {
      dnsPort: dns.port,
      stage: () => {
        for (const args of [['outbound'], ['safe-senders']]) {
          const r = t.run(STAGE, args)
          expect(r.status, r.out).toBe(0)
          expect(r.out).toMatch(/\+ rspamadm configtest\n(.*\n)*?syntax OK/)
        }
      }
    })
  }, 120000)

  afterAll(async () => {
    if (rs) await rs.stop()
    if (dns) dns.close()
    if (t) fs.rmSync(t.tmp, { recursive: true, force: true })
  }, 30000)

  const send = (from, { extra = [], user = '' } = {}) => milterSend(rs.ports.proxy, {
    ip: '192.0.2.10', user, from: user || from, rcpt: 'someone@example.org', body: 'hello\n',
    headers: [['From', from], ['To', 'someone@example.org'], ['Subject', 'test'], ['Message-ID', `<${Math.random()}@example.com>`],
      ['Date', 'Mon, 16 Nov 2026 10:00:00 +0000'], ...extra]
  })
  // The X-Boomail-DMARC changes the milter asked for: [name, value] each, '' for a removal.
  const marks = r => r.headers.filter(([n]) => n === 'X-Boomail-DMARC')

  it('adds X-Boomail-DMARC: fail when DMARC fails under p=reject or p=quarantine', async () => {
    for (const d of ['reject.example.com', 'quarantine.example.com']) {
      const r = await send(`ceo@${d}`)
      expect(r.action, d).toBe('accept')
      expect(marks(r), d).toContainEqual(['X-Boomail-DMARC', 'fail'])
    }
    await waitFor(() => rs.logFrom(0).includes('boomail_dmarc: DMARC_POLICY_REJECT: adding X-Boomail-DMARC: fail'), 10000, 'the log line')
  }, 60000)

  it('adds nothing under p=none or when DMARC passes', async () => {
    for (const d of ['none.example.com', 'pass.example.com']) {
      const r = await send(`ceo@${d}`)
      expect(r.action, d).toBe('accept')
      expect(marks(r).filter(([, v]) => v), d).toEqual([])
    }
  }, 60000)

  it('removes an X-Boomail-DMARC header the message brought, and adds its own after the removal', async () => {
    let r = await send('ceo@pass.example.com', { extra: [['X-Boomail-DMARC', 'fail'], ['X-Boomail-DMARC', 'other']] })
    expect(marks(r)).toContainEqual(['X-Boomail-DMARC', ''])
    expect(marks(r).filter(([, v]) => v)).toEqual([])
    r = await send('ceo@reject.example.com', { extra: [['X-Boomail-DMARC', 'pass']] })
    const m = marks(r)
    expect(m.findIndex(([, v]) => v === '')).toBeLessThan(m.findIndex(([, v]) => v === 'fail'))
  }, 60000)

  it('leaves mail from a logged-in user alone (the outbound settings)', async () => {
    const r = await send('ann@reject.example.com', { user: 'ann@reject.example.com', extra: [['X-Boomail-DMARC', 'fail']] })
    expect(r).toMatchObject({ action: 'accept', headers: [] })
  }, 60000)

  it('check.sh safe-senders passes against the running rspamd', () => {
    // Dovecot runs no deliveries here; the check reads the files stage.sh wrote.
    const r = t.run(CHECK, ['safe-senders'], { BOOMAIL_RSPAMD_HOST: `127.0.0.1:${rs.ports.normal}` })
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('ok: the running rspamd removes an X-Boomail-DMARC header the message brought')
  }, 60000)
})
