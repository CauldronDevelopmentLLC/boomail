// Tests for deploy/check.sh: the read-only checks, run after stage.sh has
// applied its steps to a temp server root. check.sh must change nothing and
// touch a site URL only when asked with --site.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { DEPLOY, writeShims, makeRelease, makeTree, snapshot } from './helpers.js'

const CHECK = path.join(DEPLOY, 'check.sh')
const STAGE = path.join(DEPLOY, 'stage.sh')
let tmp, root, bin, state

function env(extra = {}) {
  return {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: process.env.HOME,
    BOOMAIL_STAGE_ROOT: root,
    BOOMAIL_STAGE_WAIT: '0',
    SHIM_STATE: state,
    SHIM_FAIL: '',
    ...extra
  }
}

function check(args = [], extra) {
  const r = spawnSync('bash', [CHECK, ...args], { env: env(extra), encoding: 'utf8' })
  return { status: r.status, out: r.stdout + r.stderr }
}

function checkAsync(args, extra) {
  return new Promise(resolve => {
    const c = spawn('bash', [CHECK, ...args], { env: env(extra) })
    let out = ''
    c.stdout.on('data', d => { out += d })
    c.stderr.on('data', d => { out += d })
    c.on('close', status => resolve({ status, out }))
  })
}

const calls = () => (fs.existsSync(path.join(state, 'calls.log')) ? fs.readFileSync(path.join(state, 'calls.log'), 'utf8') : '')
const clearCalls = () => fs.writeFileSync(path.join(state, 'calls.log'), '')

function staged() {
  const tarball = makeRelease(tmp, path.join(tmp, 'upload'))
  const r = spawnSync('bash', [STAGE, 'all', tarball], { env: env(), encoding: 'utf8' })
  expect(r.status, r.stdout + r.stderr).toBe(0)
  // What Dovecot does at its start: base_dir/login gets the login user's group.
  fs.mkdirSync(path.join(root, 'var/run/dovecot/login'), { recursive: true })
  setGroup(path.join(root, 'var/run/dovecot/login'), 'dovecot')
  clearCalls()
}

// stat -c %G reports this group for path (the chgrp stand-in's record).
function setGroup(p, group) {
  fs.writeFileSync(path.join(state, 'group' + p.replaceAll('/', '_')), group + '\n')
}


beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-check-'))
  root = path.join(tmp, 'root')
  bin = path.join(tmp, 'bin')
  state = path.join(tmp, 'state')
  for (const d of [root, bin, state]) fs.mkdirSync(d)
  writeShims(bin)
  makeTree(root)
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('check.sh', () => {
  it('passes on a staged server and changes nothing', async () => {
    staged()
    // The staged server is running.
    fs.writeFileSync(path.join(state, 'active-boomail'), '')
    const before = snapshot(root)
    const r = await checkAsync([])
    expect(r.out).toContain('All checks passed.')
    expect(r.status).toBe(0)
    expect(snapshot(root)).toEqual(before)
    for (const ok of ['ok: backup has master.cf', 'ok: user boomail exists', 'ok: VERSION names base /boomail/',
      'ok: http://127.0.0.1:3100/boomail/ answers 200', 'ok: public 587 and smtps are unchanged',
      'ok: Postfix listens on 127.0.0.1:10587 only', 'ok: protocols include sieve', 'ok: user scripts live outside the Maildir',
      'ok: apache2ctl configtest', 'passdb is group boomail and group-writable', 'ok: boomail can write passdb',
      'ok: boomail can create files in the passdb directory', 'ok: every Dovecot login service runs as the imap-login user',
      "ok: the login directory has the login user's group"]) {
      expect(r.out).toContain(ok)
    }
    // Read-only: no reload, restart, enable, chgrp, chmod or write by a stand-in.
    expect(calls()).not.toMatch(/^(systemctl (reload|restart|enable|disable|daemon-reload)|postfix .*reload|useradd|userdel|chown|chgrp)/m)
  })

  it('checks write access to passdb as boomail, without touching it', () => {
    staged()
    const passdb = path.join(root, 'var/www/etc/dovecot/passdb')
    const before = fs.readFileSync(passdb, 'utf8')
    const r = check(['passwd'])
    expect(r.status).toBe(0)
    expect(calls()).toMatch(/^runuser -u boomail -- test -w \S+\/var\/www\/etc\/dovecot\/passdb$/m)
    expect(fs.readFileSync(passdb, 'utf8')).toBe(before)
  })

  it('fails the passwd check when passdb is not shared with boomail', () => {
    staged()
    // The group is right, but someone (say, the config generator) reset the mode.
    fs.chmodSync(path.join(root, 'var/www/etc/dovecot/passdb'), 0o640)
    let r = check(['passwd'])
    expect(r.status).not.toBe(0)
    expect(r.out).toMatch(/FAILED: \S+\/passdb is group boomail and group-writable/)
    // A sticky directory would stop boomail renaming over a file it does not own.
    fs.chmodSync(path.join(root, 'var/www/etc/dovecot/passdb'), 0o660)
    fs.chmodSync(path.join(root, 'var/www/etc/dovecot'), 0o1770)
    r = check(['passwd'])
    expect(r.out).toMatch(/FAILED: \S+\/dovecot has no sticky bit/)
  })

  it('fails the passwd check on a server that never ran the step', () => {
    const r = check(['passwd'])
    expect(r.status).not.toBe(0)
    expect(r.out).toMatch(/FAILED: \S+\/passdb is group boomail and group-writable/)
  })

  // The incident: managesieve-login on the default user (dovenull) gave the
  // login directory group nogroup, and every IMAP and POP3 login failed.
  it('catches a login service on another user', async () => {
    staged()
    const snippet = path.join(root, 'etc/dovecot/boomail.d/50-boomail-managesieve.conf')
    fs.writeFileSync(snippet, fs.readFileSync(snippet, 'utf8').replace(/^ {2}user = dovecot\n/m, ''))
    const r = check(['sieve'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('(managesieve-login runs as dovenull, imap-login as dovecot)')
    expect(r.out).toContain('FAILED: every Dovecot login service runs as the imap-login user')
  })

  it("catches a login directory with another group", () => {
    staged()
    setGroup(path.join(root, 'var/run/dovecot/login'), 'nogroup')
    const r = check(['sieve'])
    expect(r.status).not.toBe(0)
    expect(r.out).toMatch(/\(\S+\/var\/run\/dovecot\/login has group nogroup; the login user dovecot has group dovecot\)/)
  })

  it('reports what is missing on a server that was never staged, and changes nothing', () => {
    const before = snapshot(root)
    const r = check()
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('Some checks FAILED')
    expect(r.out).toContain('FAILED: backup has master.cf')
    expect(r.out).toContain('FAILED: master.cf has the boomail block')
    expect(snapshot(root)).toEqual(before)
  })

  it('fails the service check when boomail does not answer', () => {
    staged()
    fs.writeFileSync(path.join(state, 'active-boomail'), '')
    const r = check(['service'], { SHIM_FAIL: 'curl' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: http://127.0.0.1:3100/boomail/ answers 200')
  })

  it('checks only the steps it is given', async () => {
    staged()
    const r = await checkAsync(['postfix', 'sieve'])
    expect(r.status).toBe(0)
    expect(r.out).toContain('== check postfix')
    expect(r.out).toContain('== check sieve')
    expect(r.out).not.toContain('== check apache')
    expect(check(['nosuchstep']).out).toContain('unknown step: nosuchstep')
  })

  it('touches a site URL only with --site', () => {
    staged()
    expect(check(['apache']).status).toBe(0)
    expect(calls()).not.toContain('https://')
    expect(check().out).toContain('no site checked over HTTPS')
    expect(calls()).not.toContain('https://')
    const r = check(['apache', '--site', 'example.com', '--site', 'example.net'])
    expect(r.status).toBe(0)
    for (const host of ['example.com', 'example.net']) {
      expect(r.out).toContain(`ok: https://${host}/boomail/ answers 200`)
      expect(r.out).toContain(`ok: https://${host}/boomail/ sends the security headers`)
      expect(r.out).toContain(`ok: https://${host}/boomail/ refuses a 46 MB body (413)`)
      expect(calls()).toContain(`--data-binary @- https://${host}/boomail/api/auth/login`)
    }
    expect(calls()).not.toContain('example.org')
    expect(check(['apache', '--site', 'bad/host']).out).toContain('not a host name: bad/host')
  })

  it('reports which vhosts include the shared Apache files', () => {
    staged()
    expect(check(['apache']).out).toContain('no vhost includes it yet')
    fs.writeFileSync(path.join(root, 'var/www/example.com/etc/apache2.conf'), '<VirtualHost *:443>\n  Include /etc/apache2/boomail/boomail.conf\n</VirtualHost>\n')
    const r = check(['apache'])
    expect(r.out).toContain('included by:')
    expect(r.out).toContain('var/www/example.com/etc/apache2.conf')
    expect(check(['apache-cutover']).status).not.toBe(0) // webmail.conf is not installed before cutover
  })

  // A stand-in for the loopback submission service. Like Postfix for a client
  // that has not logged in, it allows no pipelining: input before the greeting
  // (sent after a short delay) or more than one command in a write gets
  // "554 5.5.0 Error: SMTP protocol synchronization" and the connection ends.
  // rcpt: the reply to RCPT TO.
  function smtpStandIn(rcpt) {
    return net.createServer(socket => {
      let greeted = false
      let broken = false
      const violate = () => {
        broken = true
        socket.end('554 5.5.0 Error: SMTP protocol synchronization\r\n')
      }
      setTimeout(() => { if (!broken) { greeted = true; socket.write('220 test ESMTP\r\n') } }, 50)
      socket.on('data', d => {
        if (broken) return
        const lines = d.toString().split('\r\n').filter(Boolean)
        if (!greeted || lines.length > 1) return violate()
        const line = lines[0]
        if (line.startsWith('EHLO')) socket.write('250-test\r\n250-PIPELINING\r\n250 AUTH PLAIN LOGIN\r\n')
        else if (line.startsWith('MAIL')) socket.write('250 2.1.0 Ok\r\n')
        else if (line.startsWith('RCPT')) socket.write(rcpt + '\r\n')
        else if (line.startsWith('QUIT')) socket.end('221 2.0.0 Bye\r\n')
        else socket.write('502 5.5.2 Error: command not recognized\r\n')
      })
      socket.on('error', () => {})
    })
  }

  async function probe(rcpt) {
    const server = smtpStandIn(rcpt)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      return await checkAsync(['--address', 'you@example.com', 'postfix'], { BOOMAIL_STAGE_SMTP_PORT: String(server.address().port) })
    } finally {
      server.close()
    }
  }

  it('skips the mail checks without --address', () => {
    staged()
    expect(check(['postfix']).out).toContain('skipped: owner lookup and no-login refusal')
  })

  it.each([
    ['554 5.7.1', '554 5.7.1 <someone@example.org>: Relay access denied'],
    ['530 5.7.0', '530 5.7.0 Authentication required']
  ])('passes when Postfix refuses mail without a login (%s), speaking one step at a time', async (_, rcpt) => {
    staged()
    const r = await probe(rcpt)
    expect(r.out).toContain('ok: you@example.com owns itself')
    expect(r.out).toContain('ok: mail without a login is refused')
    expect(r.out).not.toContain('5.5.0')
    expect(r.status).toBe(0)
  })

  it('fails and shows the reply when mail without a login is accepted', async () => {
    staged()
    const r = await probe('250 2.1.5 Ok')
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: mail without a login is refused')
    expect(r.out).toContain('  | not refused for want of a login: 250 2.1.5 Ok')
    expect(r.out).toContain('  | C: RCPT TO:<someone@example.org>')
  })

  it('the stand-in refuses a client that sends ahead, as Postfix does', async () => {
    const server = smtpStandIn('554 5.7.1 x')
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const reply = await new Promise(resolve => {
      let out = ''
      const c = net.connect(server.address().port, '127.0.0.1', () => c.write('EHLO localhost\r\nMAIL FROM:<a@example.com>\r\nRCPT TO:<b@example.org>\r\nQUIT\r\n'))
      c.on('data', d => { out += d })
      c.on('end', () => resolve(out))
    })
    server.close()
    expect(reply).toContain('554 5.5.0 Error: SMTP protocol synchronization')
  })

  // -- optional steps ------------------------------------------------------------------------

  const stageRun = args => {
    const r = spawnSync('bash', [STAGE, ...args], { env: env(), encoding: 'utf8' })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    clearCalls()
  }

  it('checks sender-check: the map, the mode, and the address lookup, read-only', () => {
    staged()
    let r = check(['sender-check'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: 587/inet uses the owner map of 127.0.0.1:10587')
    stageRun(['sender-check'])
    let before = snapshot(root)
    r = check(['--address', 'you@example.com', 'sender-check'])
    expect(r.status, r.out).toBe(0)
    for (const ok of ['ok: 587/inet uses the owner map of 127.0.0.1:10587', 'ok: smtps/inet checks the sender of logged-in users first',
      '  mode: log-only', 'ok: you@example.com owns itself on 587 and smtps']) expect(r.out).toContain(ok)
    expect(snapshot(root)).toEqual(before)
    stageRun(['sender-check', '--enforce'])
    before = snapshot(root)
    expect(check(['sender-check']).out).toContain('  mode: enforce')
    // The staging check still knows 587 and smtps changed only by sender-check.
    r = check(['postfix'])
    expect(r.out).toContain('ok: public 587 and smtps are unchanged apart from sender-check')
    expect(snapshot(root)).toEqual(before)
    expect(calls()).not.toMatch(/^(postfix .*reload|postconf .*-P \S+=|postconf .*-PX)/m)
  })

  it('catches 587 and smtps in different modes', () => {
    staged()
    stageRun(['sender-check', '--enforce'])
    spawnSync('bash', [path.join(bin, 'postconf'), '-c', path.join(root, 'etc/postfix'), '-P',
      'smtps/inet/smtpd_sender_restrictions=warn_if_reject,reject_authenticated_sender_login_mismatch'], { env: env() })
    const r = check(['sender-check'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('587 and smtps differ: enforce and log-only')
  })

  it('checks from-check and outbound against the files and the running rspamd, read-only', () => {
    staged()
    let r = check(['from-check', 'outbound'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('boomail-from.lua is the release')
    stageRun(['from-check'])
    stageRun(['outbound'])
    const before = snapshot(root)
    r = check(['from-check', 'outbound'])
    expect(r.status, r.out).toBe(0)
    for (const ok of ['  mode: log-only', 'ok: _rspamd can read', 'ok: the running rspamd flags a From the login does not own (log-only)',
      'ok: the running rspamd lets a login send as itself', 'ok: rspamadm configdump shows both outbound rules',
      'ok: mail from a logged-in user is not spam-scored', 'ok: mail from loopback is not spam-scored', 'ok: inbound mail is still scored']) {
      expect(r.out).toContain(ok)
    }
    expect(r.out).not.toContain('rejects it')
    expect(snapshot(root)).toEqual(before)
    stageRun(['from-check', '--enforce'])
    r = check(['from-check'])
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('ok: the running rspamd rejects it: From <addr> is not owned by <login>')
    expect(calls()).toMatch(/^rspamc -h localhost:11333 -j --user boomail-check@example\.invalid --ip 192\.0\.2\.1 /m)
    expect(calls()).not.toMatch(/^(systemctl (reload|restart)|rspamadm configtest)/m)
  })

  it('fails the outbound check when rspamd still scores mail from a login', () => {
    staged()
    stageRun(['from-check'])
    stageRun(['outbound'])
    fs.writeFileSync(path.join(root, 'etc/rspamd/local.d/settings.conf'),
      fs.readFileSync(path.join(root, 'etc/rspamd/local.d/settings.conf'), 'utf8').replaceAll('boomail_outbound_user', 'renamed'))
    const r = check(['outbound'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: rspamadm configdump shows both outbound rules')
  })

  it('checks fts: the package, the snippet and the settings Dovecot reads, read-only', () => {
    staged()
    let r = check(['fts'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: the fts_flatcurve plugin is in mail_plugin_dir')
    // What the package installs.
    const plugin = path.join(root, 'usr/lib/dovecot/modules/lib21_fts_flatcurve_plugin.so')
    fs.mkdirSync(path.dirname(plugin), { recursive: true })
    fs.writeFileSync(plugin, '')
    r = check(['fts'])
    expect(r.out).toContain("FAILED: " + root + "/etc/dovecot/boomail.d/70-boomail-fts.conf is the release's")
    stageRun(['fts'])
    const before = snapshot(root)
    r = check(['fts'])
    expect(r.status, r.out).toBe(0)
    for (const ok of ['ok: dovecot-flatcurve is installed', 'ok: the fts_flatcurve plugin is in mail_plugin_dir', "70-boomail-fts.conf is the release's", 'ok: doveconf parses the config',
      'ok: mail_plugins include fts and fts_flatcurve', 'ok: fts_autoindex is on', 'ok: flatcurve substring search is off (word starts only)']) {
      expect(r.out).toContain(ok)
    }
    expect(snapshot(root)).toEqual(before)
    expect(calls()).not.toMatch(/^(systemctl (reload|restart)|doveadm|apt)/m)
    // Without the package, it says how to install it.
    r = check(['fts'], { SHIM_FAIL: 'flatcurve' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('apt install dovecot-flatcurve')
    // The package removed while the snippet still names the plugin.
    fs.rmSync(plugin)
    r = check(['fts'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: the fts_flatcurve plugin is in mail_plugin_dir')
  })

  it('checks safe-senders: the rule, the config, the site script against the list, and the running rspamd', () => {
    staged()
    // Cutover steps 4 and 5, by hand as in the RUNBOOK.
    fs.mkdirSync(path.join(root, 'etc/dovecot/sieve/before.d'), { recursive: true })
    fs.copyFileSync(path.join(DEPLOY, 'dovecot/sieve/before.d/10-spam.sieve'), path.join(root, 'etc/dovecot/sieve/before.d/10-spam.sieve'))
    fs.copyFileSync(path.join(DEPLOY, 'dovecot/boomail.d/60-boomail-lmtp-sieve.conf'), path.join(root, 'etc/dovecot/boomail.d/60-boomail-lmtp-sieve.conf'))
    let r = check(['safe-senders'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain("FAILED: " + root + "/etc/dovecot/sieve/before.d/10-spam.sieve is the release's safe-senders rule")
    stageRun(['safe-senders'])
    const before = snapshot(root)
    r = check(['safe-senders'])
    expect(r.status, r.out).toBe(0)
    for (const ok of ["10-spam.sieve is the release's safe-senders rule", "65-boomail-safe-senders.conf is the release's",
      'ok: include :global reads /etc/dovecot/sieve/global', 'ok: the spam rule is compiled per user',
      'boomail-safe-site.sieve matches', 'ok: the site script and the rule are compiled', "boomail-dmarc.lua is the release's",
      "ok: no user's compiled spam rule refers to a deleted boomail-safe script",
      'ok: the running rspamd removes an X-Boomail-DMARC header the message brought']) {
      expect(r.out).toContain(ok)
    }
    expect(snapshot(root)).toEqual(before)
    expect(calls()).not.toMatch(/^(systemctl (reload|restart)|sievec|rspamadm configtest)/m)
    expect(calls()).toMatch(/^rspamc -h localhost:11333 -j --ip 192\.0\.2\.1 /m)
    // A compiled rule that includes a user script that is gone (Dovecot 2.4.1 crashes on it).
    const bin = path.join(root, 'var/spool/vmail/example.com/sieve/.boomail-bin/test')
    fs.mkdirSync(bin, { recursive: true })
    fs.writeFileSync(path.join(bin, '10-spam.svbin'), 'boomail-safe\0file\0personal\0')
    r = check(['safe-senders'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain(`  (test@example.com: run rm -r ${bin})`)
    expect(r.out).toContain("FAILED: no user's compiled spam rule refers to a deleted boomail-safe script")
    fs.mkdirSync(path.join(root, 'var/spool/vmail/example.com/sieve/test'), { recursive: true })
    fs.writeFileSync(path.join(root, 'var/spool/vmail/example.com/sieve/test/boomail-safe.sieve'), '')
    expect(check(['safe-senders']).status).toBe(0)
    // A list edited but not applied.
    fs.appendFileSync(path.join(root, 'etc/boomail/safe-senders.txt'), 'ann@example.com\n')
    r = check(['safe-senders'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('boomail-safe-site.sieve matches ' + root + '/etc/boomail/safe-senders.txt (else run stage.sh safe-senders)')
    expect(r.out).toContain('FAILED')
  })

  it('does not run the optional steps unless asked', () => {
    staged()
    fs.writeFileSync(path.join(state, 'active-boomail'), '')
    const r = check()
    for (const s of ['sender-check', 'from-check', 'outbound', 'apache-cutover', 'fts', 'safe-senders', 'ai', 'imap-limit']) expect(r.out).not.toContain(`== check ${s}`)
    expect(calls()).not.toMatch(/^rspamc /m)
  })

  const stage = (...args) => {
    const r = spawnSync('bash', [STAGE, ...args], { env: env(), encoding: 'utf8' })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    clearCalls()
  }

  it('checks ai: the secret, ai.json, the drop-in and the chat stream, read-only', () => {
    staged()
    let r = check(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: ' + root + '/etc/boomail/secret is a file of at least 32 bytes')

    stage('ai')
    const before = snapshot(root)
    r = check(['ai'])
    expect(r.out).toContain('All checks passed.')
    expect(r.status).toBe(0)
    for (const ok of ['secret is a file of at least 32 bytes', "secret is boomail's, mode 600", 'ai.json is group boomail, mode 640',
      'ai.json passes the site check', '50-boomail-ai.conf is the release\'s', 'boomail.conf streams /boomail/api/ai/chat',
      'ok: systemd allows boomail loopback', 'ok: systemd denies boomail the LAN, link-local and multicast, not everything',
      'ok: boomail can reach every resolver in /etc/resolv.conf',
      'ok: boomail can read the secret', 'ok: boomail can read ai.json']) {
      expect(r.out).toContain(ok)
    }
    expect(r.out).toContain('| ok: ' + root + '/etc/boomail/ai.json: AI on')
    expect(snapshot(root)).toEqual(before)
    expect(calls()).not.toMatch(/^(systemctl (reload|restart|daemon-reload)|chown|chgrp|curl)/m)
    // The secret's bytes are never printed.
    expect(r.out).not.toContain(fs.readFileSync(path.join(root, 'etc/boomail/secret')).toString('hex'))

    // A LAN resolver added after stage.sh ai ran.
    fs.writeFileSync(path.join(root, 'etc/resolv.conf'), 'nameserver 192.168.1.1\n')
    r = check(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('(resolver 192.168.1.1 is blocked: run stage.sh ai)')
    stage('ai')
    expect(check(['ai']).status).toBe(0)
    // The drop-in on disk but not what systemd applies (the base unit's deny-all).
    const dropin = path.join(root, 'etc/systemd/system/boomail.service.d/50-boomail-ai.conf')
    const saved = fs.readFileSync(dropin, 'utf8')
    fs.writeFileSync(path.join(root, 'etc/systemd/system/boomail.service.d/99-test.conf'), '[Service]\nIPAddressDeny=any\n')
    r = check(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: systemd denies boomail the LAN')
    fs.rmSync(path.join(root, 'etc/systemd/system/boomail.service.d/99-test.conf'))
    expect(fs.readFileSync(dropin, 'utf8')).toBe(saved)

    // A world-readable secret, then an ai.json core would refuse.
    fs.chmodSync(path.join(root, 'etc/boomail/secret'), 0o644)
    r = check(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain("FAILED: " + root + "/etc/boomail/secret is boomail's, mode 600")
    fs.chmodSync(path.join(root, 'etc/boomail/secret'), 0o600)
    fs.writeFileSync(path.join(root, 'etc/boomail/ai.json'), '{ "dataCollection": "allow" }\n')
    r = check(['ai'])
    expect(r.status).not.toBe(0)

    expect(r.out).toContain('dataCollection: ')
    expect(r.out).toContain('FAILED: ' + root + '/etc/boomail/ai.json passes the site check')
  })

  it('checks imap-limit: the snippet and the value Dovecot reads', () => {
    staged()
    let r = check(['imap-limit'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAILED: ' + root + '/etc/dovecot/boomail.d/40-boomail-imap-limit.conf sets a limit')
    stage('imap-limit', '25')
    r = check(['imap-limit'])
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('ok: Dovecot reads mail_max_userip_connections = 25')
    expect(calls()).not.toMatch(/^systemctl /m)
  })
})
