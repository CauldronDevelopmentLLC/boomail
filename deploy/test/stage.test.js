// Tests for deploy/stage.sh. They run it as the current user against a temp
// root (BOOMAIL_STAGE_ROOT) with stand-ins on PATH for the system commands.
// Each stand-in records its call in calls.log and keeps a little state.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEPLOY, MASTER, DOVECOT, writeShims, makeRelease, makeTree as makeTreeIn, snapshot as snap } from './helpers.js'

const STAGE = path.join(DEPLOY, 'stage.sh')

let tmp, root, bin, state, tarball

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

function stage(args, extra) {
  const r = spawnSync('bash', [STAGE, ...args], { env: env(extra), encoding: 'utf8' })
  return { status: r.status, out: r.stdout + r.stderr }
}


const read = p => fs.readFileSync(path.join(root, p), 'utf8')
const exists = p => fs.existsSync(path.join(root, p))
const calls = () => (fs.existsSync(path.join(state, 'calls.log')) ? fs.readFileSync(path.join(state, 'calls.log'), 'utf8') : '')

const snapshot = () => snap(root)
const mode = p => fs.statSync(path.join(root, p)).mode & 0o7777

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-stage-'))
  root = path.join(tmp, 'root')
  bin = path.join(tmp, 'bin')
  state = path.join(tmp, 'state')
  for (const d of [root, bin, state]) fs.mkdirSync(d)
  writeShims(bin)
  makeTreeIn(root)
  // passdb as it might be before staging: a sticky directory, a file not group-writable.
  fs.chmodSync(path.join(root, 'var/www/etc/dovecot'), 0o1750)
  fs.chmodSync(path.join(root, 'var/www/etc/dovecot/passdb'), 0o640)
  tarball = makeRelease(tmp, path.join(tmp, 'upload'))
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('stage.sh', () => {
  it('runs every step on a fresh server', () => {
    const r = stage(['all', tarball])
    expect(r.out).toContain('== done')
    expect(r.status).toBe(0)
    expect(fs.readlinkSync(path.join(root, 'opt/boomail/current'))).toBe(path.join(root, 'opt/boomail/releases/boomail-abc1234'))
    expect(read('etc/postfix/master.cf')).toBe(`${MASTER}\n# boomail: begin\n${fs.readFileSync(path.join(DEPLOY, 'postfix/master.cf.boomail'), 'utf8').trimEnd()}\n# boomail: end\n`)
    expect(read('etc/dovecot/dovecot.conf')).toBe(`${DOVECOT}\n# boomail: begin\n!include_try ${root}/etc/dovecot/boomail.d/*.conf\n# boomail: end\n`)
    for (const p of ['etc/systemd/system/boomail.service', 'etc/boomail/boomail.env',
      'etc/postfix/boomail-sender-self.regexp', 'etc/postfix/boomail-sender-domain.regexp', 'etc/dovecot/boomail.d/50-boomail-managesieve.conf',
      'etc/apache2/boomail/boomail.conf',
      'var/spool/vmail/example.com/sieve/', 'var/spool/vmail/example.org/sieve/', 'root/boomail-backup/staging/postconf-M-public.txt']) {
      expect(exists(p), p).toBe(true)
    }
    // One shared, host-agnostic Apache file: no per-site files, directories or links.
    expect(fs.readdirSync(path.join(root, 'etc/apache2/boomail'))).toEqual(['boomail.conf'])
    expect(fs.lstatSync(path.join(root, 'etc/apache2/boomail/boomail.conf')).isFile()).toBe(true)
    expect(read('etc/apache2/boomail/boomail.conf')).toBe(fs.readFileSync(path.join(DEPLOY, 'apache/boomail-staging.conf'), 'utf8'))
    // boomail may write passdb and create files next to it; the old owner and mode are kept.
    expect(mode('var/www/etc/dovecot')).toBe(0o770)
    expect(mode('var/www/etc/dovecot/passdb')).toBe(0o660)
    expect(read('root/boomail-backup/passwd-perms.txt')).toMatch(/^dir \d+:\d+ 1750\nfile \d+:\d+ 640\n$/)
    const c = calls()
    for (const call of ['chgrp boomail', 'useradd --system', 'systemctl enable --now boomail', 'postfix -c', 'systemctl restart dovecot', 'apache2ctl configtest', 'systemctl reload apache2']) {
      expect(c).toContain(call)
    }
    // Every command is printed, and the run is logged.
    expect(r.out).toMatch(/^\+ install -D -m 0644 .*master|^\+ append the boomail block to .*master\.cf$/m)
    const logs = fs.readdirSync(path.join(root, 'root/boomail-backup')).filter(f => f.startsWith('stage-'))
    expect(logs.length).toBe(1)
    expect(read(`root/boomail-backup/${logs[0]}`)).toContain('== done')
    // The one generator line is printed, and no site URL is touched.
    expect(r.out).toContain('  Include /etc/apache2/boomail/boomail.conf')
    // stage.sh runs no result checks: no curl, ss or postmap, no site URL.
    expect(c).not.toMatch(/^(curl|ss|postmap) /m)
    expect(c).not.toContain('https://')
    expect(r.out).toContain('then run check.sh')
  })

  it('changes nothing on a second run', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const before = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = stage(['all', tarball])
    expect(r.status).toBe(0)
    const after = snapshot()
    // Only the new log file differs.
    const changed = Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k])
    expect(changed.every(k => k.startsWith('root/boomail-backup/stage-'))).toBe(true)
    expect(calls()).not.toContain('useradd')
    expect(r.out).toContain('already has the boomail block')
    expect(r.out).toContain('already points to boomail-abc1234')
    expect(exists('opt/boomail/previous')).toBe(false)
  })

  it('replaces a boomail block that differs from the release, and keeps the rest of the file', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const master = path.join(root, 'etc/postfix/master.cf')
    const old = fs.readFileSync(master, 'utf8')
    fs.writeFileSync(master, old.replace('-o syslog_name=postfix/boomail', '-o syslog_name=postfix/boomail-old'))
    const r = stage(['postfix'])
    expect(r.status).toBe(0)
    expect(r.out).toContain('replace the boomail block in')
    expect(fs.readFileSync(master, 'utf8')).toBe(old)
  })

  // The command a stopped step prints, run as printed.
  function printedRollback(out) {
    const line = out.split('\n').find(l => /^ {2}BOOMAIL_STAGE_ROOT=\S+ \S+stage\.sh rollback [\w-]+$/.test(l))
    expect(line, 'a rollback command').toBeTruthy()
    const r = spawnSync('bash', ['-c', line.trim()], { env: env(), encoding: 'utf8' })
    return { status: r.status, out: r.stdout + r.stderr }
  }

  it('stops at a failed postfix check, leaves the edit unloaded, and prints the rollback', () => {
    const r = stage(['all', tarball], { SHIM_FAIL: 'postfix-check' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('STOPPED at step "postfix". Nothing was undone.')
    expect(r.out).toContain('The edited Postfix config is on disk but NOT loaded.')
    expect(r.out).not.toContain('== rollback')
    expect(read('etc/postfix/master.cf')).toContain('# boomail: begin')
    expect(calls()).not.toMatch(/^postfix .* reload$/m)
    expect(r.out).not.toContain('== 8 sieve')
    expect(read('etc/dovecot/dovecot.conf')).toBe(DOVECOT)
    // The printed command restores master.cf byte for byte.
    expect(printedRollback(r.out).status).toBe(0)
    expect(read('etc/postfix/master.cf')).toBe(MASTER)
    expect(exists('etc/postfix/boomail-sender-self.regexp')).toBe(false)
  })

  // The incident: a third login service on the default user (dovenull) gave
  // base_dir/login the wrong group at Dovecot's start, and every IMAP and
  // POP3 login failed. managesieve-login must copy imap-login's user and chroot.
  it('gives managesieve-login the live login user and chroot, and restarts Dovecot', () => {
    const r = stage(['all', tarball])
    expect(r.status).toBe(0)
    const snippet = read('etc/dovecot/boomail.d/50-boomail-managesieve.conf')
    const block = snippet.match(/^service managesieve-login \{[\s\S]*?\n\}/m)[0]
    expect(block).toMatch(/^ {2}user = dovecot$/m)
    expect(block).toMatch(/^ {2}chroot = login$/m)
    expect(r.out).toContain('restarting Dovecot (not reloading)')
    expect(calls()).toMatch(/^systemctl restart dovecot$/m)
    expect(calls()).not.toMatch(/^systemctl reload dovecot$/m)
  })

  it('never restarts Dovecot when doveconf fails, and prints the rollback', () => {
    const r = stage(['all', tarball], { SHIM_FAIL: 'doveconf' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('STOPPED at step "sieve"')
    expect(r.out).toContain('The edited Dovecot config is on disk but NOT loaded.')
    expect(read('etc/dovecot/dovecot.conf')).toContain('# boomail: begin')
    expect(calls()).not.toMatch(/^systemctl (reload|restart) dovecot$/m)
    // Rolled back by hand once doveconf is happy again.
    expect(printedRollback(r.out).status).toBe(0)
    expect(read('etc/dovecot/dovecot.conf')).toBe(DOVECOT)
    expect(exists('etc/dovecot/boomail.d')).toBe(false)
  })

  it('never reloads Apache when configtest fails', () => {
    const r = stage(['all', tarball], { SHIM_FAIL: 'apache' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('The edited Apache config is on disk but NOT loaded.')
    expect(calls()).not.toContain('systemctl reload apache2')
    expect(exists('etc/apache2/boomail/boomail.conf')).toBe(true)
    expect(printedRollback(r.out).status).toBe(0)
    expect(exists('etc/apache2/boomail')).toBe(false)
  })

  it('stops before any change when dovecot-managesieved is missing', () => {
    const before = snapshot()
    const r = stage(['all', tarball], { SHIM_FAIL: 'managesieve' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('apt install dovecot-managesieved')
    const after = snapshot()
    expect(Object.keys(after).filter(k => before[k] !== after[k]).every(k => k.startsWith('root/'))).toBe(true)
  })

  it('rolls back each step', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    for (const step of ['apache', 'sieve', 'postfix', 'passwd', 'service', 'release', 'user']) {
      expect(stage(['rollback', step]).status, step).toBe(0)
    }
    expect(read('etc/postfix/master.cf')).toBe(MASTER)
    expect(read('etc/dovecot/dovecot.conf')).toBe(DOVECOT)
    for (const p of ['etc/systemd/system/boomail.service', 'etc/boomail/boomail.env',
      'etc/postfix/boomail-sender-self.regexp', 'etc/dovecot/boomail.d', 'etc/apache2/boomail',
      'opt/boomail/current', 'var/spool/vmail/example.com/sieve']) {
      expect(exists(p), p).toBe(false)
    }
    expect(fs.existsSync(path.join(state, 'user'))).toBe(false)
    // rollback passwd restores the exact mode, sticky bit included.
    expect(mode('var/www/etc/dovecot')).toBe(0o1750)
    expect(mode('var/www/etc/dovecot/passdb')).toBe(0o640)
    expect(exists('root/boomail-backup/passwd-perms.txt')).toBe(false)
  })

  const includeIn = (site, file) => fs.writeFileSync(path.join(root, `var/www/${site}/etc/apache2.conf`),
    `<VirtualHost *:443>\n  Include /etc/apache2/boomail/${file}\n</VirtualHost>\n`)

  it('refuses to roll back apache while a vhost still includes the file', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    includeIn('example.com', 'boomail.conf')
    const r = stage(['rollback', 'apache'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('etc/apache2/boomail/boomail.conf is still included')
    expect(r.out).toContain('Remove "Include /etc/apache2/boomail/boomail.conf" from your vhost generator')
    expect(exists('etc/apache2/boomail/boomail.conf')).toBe(true)
    // Once the generator drops the line, the rollback goes through.
    fs.writeFileSync(path.join(root, 'var/www/example.com/etc/apache2.conf'), '<VirtualHost *:443>\n</VirtualHost>\n')
    expect(stage(['rollback', 'apache']).status).toBe(0)
    expect(exists('etc/apache2/boomail')).toBe(false)
  })

  it('installs the shared cutover file and guards its rollback the same way', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const r = stage(['apache-cutover'])
    expect(r.status).toBe(0)
    expect(r.out).toContain('  Include /etc/apache2/boomail/webmail.conf')
    expect(fs.readdirSync(path.join(root, 'etc/apache2/boomail')).sort()).toEqual(['boomail.conf', 'webmail.conf'])
    includeIn('example.org', 'webmail.conf')
    expect(stage(['rollback', 'apache-cutover']).status).not.toBe(0)
    expect(exists('etc/apache2/boomail/webmail.conf')).toBe(true)
    fs.writeFileSync(path.join(root, 'var/www/example.org/etc/apache2.conf'), '<VirtualHost *:443>\n</VirtualHost>\n')
    expect(stage(['rollback', 'apache-cutover']).status).toBe(0)
    expect(fs.readdirSync(path.join(root, 'etc/apache2/boomail'))).toEqual(['boomail.conf'])
  })

  it('switches back to the previous release', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const first = path.join(root, 'opt/boomail/releases/boomail-abc1234')
    const other = makeRelease(tmp, path.join(tmp, 'upload'), 'def5678')
    expect(stage(['release', other]).status).toBe(0)
    expect(read('opt/boomail/previous').trim()).toBe(first)
    expect(stage(['rollback', 'release']).status).toBe(0)
    expect(fs.readlinkSync(path.join(root, 'opt/boomail/current'))).toBe(first)
  })

  it('stops on a damaged tarball and switches nothing', () => {
    const bad = path.join(tmp, 'upload', 'boomail-bad1234.tar.gz')
    fs.writeFileSync(bad, fs.readFileSync(tarball).subarray(0, 200))
    const r = stage(['release', bad])
    expect(r.status).not.toBe(0)
    expect(exists('opt/boomail/current')).toBe(false)
  })

  it('keeps the first recorded owner and mode when passwd runs again', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const first = read('root/boomail-backup/passwd-perms.txt')
    const r = stage(['passwd'])
    expect(r.status).toBe(0)
    expect(r.out).toContain('keeps the owner and mode from before the first run')
    expect(read('root/boomail-backup/passwd-perms.txt')).toBe(first)
    expect(stage(['rollback', 'passwd']).status).toBe(0)
    expect(mode('var/www/etc/dovecot')).toBe(0o1750)
  })

  it('points to check.sh for checks', () => {
    const r = stage(['check'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('checks moved to check.sh')
  })

  it('changes nothing in a dry run', () => {
    const before = snapshot()
    const r = stage(['--dry-run', 'all', tarball])
    expect(r.status).toBe(0)
    expect(snapshot()).toEqual(before)
    expect(calls()).not.toMatch(/^(useradd|systemctl (enable|reload|restart|daemon-reload)|postfix|apache2ctl|chown)/m)
    expect(r.out).toContain('+ useradd --system')
    expect(r.out).toContain('+ append the boomail block to')
  })

  it('refuses to run without root on the real file system', () => {
    const r = spawnSync('bash', [STAGE, 'backup'], { env: { ...env(), BOOMAIL_STAGE_ROOT: '' }, encoding: 'utf8' })
    if (process.getuid() === 0) return
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('run this as root')
  })

  it('refuses the service step without a release', () => {
    const r = stage(['service'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('opt/boomail/current is missing')
  })


  // -- optional steps ------------------------------------------------------------------------

  const pc = args => spawnSync('bash', [path.join(bin, 'postconf'), '-c', path.join(root, 'etc/postfix'), ...args],
    { env: env(), encoding: 'utf8' }).stdout
  const publicM = () => pc(['-M', '587/inet', 'smtps/inet'])
  const MAP = fs.readFileSync(path.join(DEPLOY, 'postfix/master.cf.boomail'), 'utf8').match(/-o smtpd_sender_login_maps=(\S+)/)[1]

  it('sender-check: log-only, then enforce, keeps the old restrictions after the check, and rolls back exactly', () => {
    const before = publicM()
    let r = stage(['sender-check'])
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('== sender-check (log-only)')
    for (const svc of ['587/inet', 'smtps/inet']) {
      expect(pc(['-P', `${svc}/smtpd_sender_login_maps`])).toBe(`${svc}/smtpd_sender_login_maps = ${MAP}\n`)
      expect(pc(['-P', `${svc}/smtpd_sender_restrictions`])).toBe(`${svc}/smtpd_sender_restrictions = ` +
        'warn_if_reject,reject_authenticated_sender_login_mismatch,permit_mynetworks,reject_unknown_address\n')
    }
    expect(r.out).toContain("grep 'reject_warning: .*not owned by user' /var/log/mail.log")
    expect(r.out).toMatch(/To undo: \S+stage\.sh rollback sender-check/)
    expect(calls()).toMatch(/^postfix -c \S+ check\npostfix -c \S+ reload$/m)
    expect(exists('etc/postfix/boomail-sender-self.regexp')).toBe(true)
    // The other services and their overrides are untouched.
    expect(pc(['-P', '587/inet/smtpd_tls_security_level'])).toBe('587/inet/smtpd_tls_security_level = encrypt\n')
    expect(pc(['-P', 'smtps/inet/smtpd_tls_wrappermode'])).toBe('smtps/inet/smtpd_tls_wrappermode = yes\n')
    const record = read('root/boomail-backup/sender-check-before.txt')

    r = stage(['sender-check', '--enforce'])
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('keeps the overrides from before the first run')
    expect(pc(['-P', '587/inet/smtpd_sender_restrictions'])).toBe(
      '587/inet/smtpd_sender_restrictions = reject_authenticated_sender_login_mismatch,permit_mynetworks,reject_unknown_address\n')
    expect(read('root/boomail-backup/sender-check-before.txt')).toBe(record)

    r = stage(['rollback', 'sender-check'])
    expect(r.status, r.out).toBe(0)
    expect(publicM()).toBe(before)
    expect(exists('root/boomail-backup/sender-check-before.txt')).toBe(false)
    expect(exists('etc/postfix/boomail-sender-self.regexp')).toBe(false)
  })

  it('sender-check puts back an override the services had before', () => {
    pc(['-P', '587/inet/smtpd_sender_restrictions=permit_sasl_authenticated,reject'])
    const before = publicM()
    expect(stage(['sender-check', '--enforce']).status).toBe(0)
    expect(pc(['-P', '587/inet/smtpd_sender_restrictions'])).toBe(
      '587/inet/smtpd_sender_restrictions = reject_authenticated_sender_login_mismatch,permit_sasl_authenticated,reject\n')
    expect(pc(['-P', 'smtps/inet/smtpd_sender_restrictions'])).toContain('mismatch,permit_mynetworks,reject_unknown_address')
    expect(stage(['rollback', 'sender-check']).status).toBe(0)
    expect(publicM()).toBe(before)
  })

  it('sender-check is not part of all, and rollback postfix keeps the regexp files it uses', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    expect(pc(['-P', '587/inet/smtpd_sender_restrictions'])).toBe('')
    expect(stage(['sender-check']).status).toBe(0)
    let r = stage(['rollback', 'postfix'])
    expect(r.out).toContain('keeping the boomail-sender-*.regexp files: sender-check uses them')
    expect(exists('etc/postfix/boomail-sender-domain.regexp')).toBe(true)
    r = stage(['rollback', 'sender-check'])
    expect(r.status).toBe(0)
    expect(exists('etc/postfix/boomail-sender-domain.regexp')).toBe(false)
    expect(read('etc/postfix/master.cf')).not.toContain('boomail')
  })

  it('sender-check stops at a failed postfix check, never reloads, and prints the rollback', () => {
    const before = publicM()
    const r = stage(['sender-check', '--enforce'], { SHIM_FAIL: 'postfix-check' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('STOPPED at step "sender-check". Nothing was undone.')
    expect(r.out).toContain('The edited Postfix config is on disk but NOT loaded.')
    expect(calls()).not.toMatch(/^postfix .* reload$/m)
    expect(printedRollback(r.out).status).toBe(0)
    expect(publicM()).toBe(before)
  })

  it('sender-check refuses a bad option and a server without the alias map', () => {
    expect(stage(['sender-check', '--sometimes']).out).toContain('unknown option --sometimes')
    fs.rmSync(path.join(root, 'var/www/etc/postfix/valias.txt.db'))
    const r = stage(['sender-check'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('valias.txt.db is missing')
    expect(exists('root/boomail-backup/sender-check-before.txt')).toBe(false)
  })

  it('from-check installs the rule in log-only mode, switches to enforce, and rolls back', () => {
    let r = stage(['from-check'])
    expect(r.status, r.out).toBe(0)
    expect(read('etc/rspamd/lua.local.d/boomail-from.lua')).toBe(fs.readFileSync(path.join(DEPLOY, 'rspamd/boomail-from.lua'), 'utf8'))
    expect(read('etc/rspamd/modules.local.d/boomail_from.conf')).toContain(`\nboomail_from {\n  mode = "log-only";\n  valias = "${root}/var/www/etc/postfix/valias.txt";\n}\n`)
    expect(calls()).toMatch(/^rspamadm configtest\nsystemctl reload rspamd$/m)
    expect(r.out).toContain("grep 'boomail_from: From' /var/log/rspamd/rspamd.log")
    expect(r.out).toMatch(/To undo: \S+stage\.sh rollback from-check/)
    // actions.conf is never touched.
    expect(read('etc/rspamd/local.d/actions.conf')).toBe('reject = null;\nadd_header = 6;\ngreylist = 4;\n')
    r = stage(['from-check', '--enforce'])
    expect(r.status).toBe(0)
    expect(read('etc/rspamd/modules.local.d/boomail_from.conf')).toContain('mode = "enforce";')
    r = stage(['from-check', '--enforce'])
    expect(r.out).toContain('already sets mode enforce')
    expect(stage(['rollback', 'from-check']).status).toBe(0)
    expect(exists('etc/rspamd/lua.local.d/boomail-from.lua')).toBe(false)
    expect(exists('etc/rspamd/modules.local.d/boomail_from.conf')).toBe(false)
  })

  it('from-check never reloads rspamd when configtest fails, and prints the rollback', () => {
    const r = stage(['from-check', '--enforce'], { SHIM_FAIL: 'rspamd' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('STOPPED at step "from-check"')
    expect(r.out).toContain('The edited rspamd config is on disk but NOT loaded.')
    expect(calls()).not.toMatch(/^systemctl (reload|restart) rspamd$/m)
    // Rolled back by hand once configtest is happy again.
    expect(printedRollback(r.out).status).toBe(0)
    expect(exists('etc/rspamd/lua.local.d/boomail-from.lua')).toBe(false)
  })

  it('outbound adds its block to settings.conf, keeps the rest, and rolls back to the same bytes', () => {
    let r = stage(['outbound'])
    expect(r.status, r.out).toBe(0)
    const body = fs.readFileSync(path.join(DEPLOY, 'rspamd/settings.conf.boomail'), 'utf8').trimEnd()
    expect(read('etc/rspamd/local.d/settings.conf')).toBe(`\n# boomail: begin\n${body}\n# boomail: end\n`)
    expect(calls()).toMatch(/^rspamadm configtest\nsystemctl reload rspamd$/m)
    expect(stage(['outbound']).out).toContain('already has the boomail block')
    expect(stage(['rollback', 'outbound']).status).toBe(0)
    expect(exists('etc/rspamd/local.d/settings.conf')).toBe(false)
    // An existing settings.conf keeps its rules.
    const mine = 'whitelist {\n  priority = low;\n  rcpt = "postmaster@example.com";\n  want_spam = yes;\n}\n'
    fs.writeFileSync(path.join(root, 'etc/rspamd/local.d/settings.conf'), mine)
    expect(stage(['outbound']).status).toBe(0)
    expect(read('etc/rspamd/local.d/settings.conf').startsWith(mine)).toBe(true)
    expect(stage(['rollback', 'outbound']).status).toBe(0)
    expect(read('etc/rspamd/local.d/settings.conf')).toBe(mine)
  })

  it('outbound refuses a settings.conf that already has a rule of the same name', () => {
    const other = 'boomail_outbound_user {\n  authenticated = yes;\n}\n'
    fs.writeFileSync(path.join(root, 'etc/rspamd/local.d/settings.conf'), other)
    const r = stage(['outbound'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('already has a rule boomail_outbound_user outside the boomail markers')
    expect(read('etc/rspamd/local.d/settings.conf')).toBe(other)
    expect(calls()).not.toContain('systemctl reload rspamd')
  })

  it('changes nothing in a dry run of the optional steps', () => {
    const before = snapshot()
    for (const cmd of [['sender-check', '--enforce'], ['from-check', '--enforce'], ['outbound'], ['fts'], ['safe-senders']]) {
      const r = stage(['--dry-run', ...cmd])
      expect(r.status, r.out).toBe(0)
    }
    expect(snapshot()).toEqual(before)
    expect(calls()).not.toMatch(/^(postfix|systemctl|rspamadm|doveconf|sievec|node)/m)
    expect(calls()).not.toMatch(/^postconf .*-P \S+=/m)
  })

  // -- optional: full-text search --------------------------------------------------------------

  const FTS = 'etc/dovecot/boomail.d/70-boomail-fts.conf'

  it('fts is not part of all; it installs the snippet, reloads Dovecot after doveconf, and rolls back', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    expect(exists(FTS)).toBe(false)
    const conf = read('etc/dovecot/dovecot.conf')
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    let r = stage(['fts'])
    expect(r.status, r.out).toBe(0)
    expect(read(FTS)).toBe(fs.readFileSync(path.join(DEPLOY, 'dovecot/boomail.d/70-boomail-fts.conf'), 'utf8'))
    // The package check first, the parse check before the reload; a reload, not a restart.
    expect(calls()).toMatch(/^dpkg-query .*dovecot-flatcurve\n[\s\S]*^doveconf -c \S+ -n\nsystemctl reload dovecot$/m)
    expect(calls()).not.toMatch(/^systemctl restart dovecot$/m)
    // It installs no package and builds no index: it prints the commands.
    expect(calls()).not.toMatch(/^(apt|apt-get|doveadm) /m)
    expect(r.out).toContain("doveadm index -A '*'")
    expect(r.out).toMatch(/To undo: \S+stage\.sh rollback fts/)
    expect(read('etc/dovecot/dovecot.conf')).toBe(conf)
    // Safe to run twice.
    const before = snapshot()
    expect(stage(['fts']).status).toBe(0)
    const after = snapshot()
    expect(Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]).every(k => k.startsWith('root/boomail-backup/stage-'))).toBe(true)

    fs.writeFileSync(path.join(state, 'calls.log'), '')
    r = stage(['rollback', 'fts'])
    expect(r.status, r.out).toBe(0)
    expect(exists(FTS)).toBe(false)
    expect(r.out).toContain('fts-flatcurve/')
    expect(calls()).toMatch(/^doveconf -c \S+ -n\nsystemctl reload dovecot$/m)
    // The sieve step's snippet and include stay.
    expect(exists('etc/dovecot/boomail.d/50-boomail-managesieve.conf')).toBe(true)
    expect(read('etc/dovecot/dovecot.conf')).toBe(conf)
  })

  it('fts stops before any change when dovecot-flatcurve is missing, and says how to install it', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const before = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = stage(['fts'], { SHIM_FAIL: 'flatcurve' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAIL: dovecot-flatcurve is not installed. Run "apt install dovecot-flatcurve", then run this again.')
    const after = snapshot()
    expect(Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]).every(k => k.startsWith('root/'))).toBe(true)
    expect(calls()).not.toMatch(/^(systemctl|doveconf|apt|apt-get)/m)
  })

  it('fts refuses a server where Dovecot does not read boomail.d yet', () => {
    const r = stage(['fts'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('has no boomail include')
    expect(r.out).toContain('Run stage.sh sieve first.')
    expect(exists(FTS)).toBe(false)
  })

  it('fts never reloads Dovecot when doveconf fails, and prints the rollback', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = stage(['fts'], { SHIM_FAIL: 'doveconf' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('STOPPED at step "fts". Nothing was undone.')
    expect(r.out).toContain('The edited Dovecot config is on disk but NOT loaded.')
    expect(exists(FTS)).toBe(true)
    expect(calls()).not.toMatch(/^systemctl (reload|restart) dovecot$/m)
    // Rolled back by hand once doveconf is happy again.
    expect(printedRollback(r.out).status).toBe(0)
    expect(exists(FTS)).toBe(false)
    expect(exists('etc/dovecot/boomail.d/50-boomail-managesieve.conf')).toBe(true)
  })

  // -- optional: safe senders ------------------------------------------------------------------

  const RULE = 'etc/dovecot/sieve/before.d/10-spam.sieve'
  const SITE = 'etc/dovecot/sieve/global/boomail-safe-site.sieve'
  const SAFE_CONF = 'etc/dovecot/boomail.d/65-boomail-safe-senders.conf'
  const LIST = 'etc/boomail/safe-senders.txt'
  const DMARC = 'etc/rspamd/lua.local.d/boomail-dmarc.lua'
  const release = p => fs.readFileSync(path.join(DEPLOY, p), 'utf8')
  const PLAIN = release('dovecot/sieve/before.d/10-spam.sieve')
  const site = list => spawnSync(process.execPath, [path.join(DEPLOY, 'safe-senders-site.js'), list], { encoding: 'utf8' })

  // Staging, then cutover steps 4 and 5 as the RUNBOOK does them by hand.
  function cutover() {
    expect(stage(['all', tarball]).status).toBe(0)
    fs.mkdirSync(path.join(root, 'etc/dovecot/sieve/before.d'), { recursive: true })
    fs.writeFileSync(path.join(root, RULE), PLAIN)
    fs.writeFileSync(path.join(root, 'etc/dovecot/sieve/before.d/10-spam.svbin'), 'compiled\n')
    fs.copyFileSync(path.join(DEPLOY, 'dovecot/boomail.d/60-boomail-lmtp-sieve.conf'), path.join(root, 'etc/dovecot/boomail.d/60-boomail-lmtp-sieve.conf'))
    fs.writeFileSync(path.join(state, 'calls.log'), '')
  }

  it('safe-senders installs the config, the site script and the rule (sievec first), and the DMARC rule', () => {
    cutover()
    const r = stage(['safe-senders'])
    expect(r.status, r.out).toBe(0)
    expect(read(LIST)).toBe(release('safe-senders.txt.example'))
    expect(read(SITE)).toBe(site(path.join(DEPLOY, 'safe-senders.txt.example')).stdout)
    expect(read(RULE)).toBe(release('dovecot/sieve/10-spam-safe-senders.sieve'))
    expect(read(SAFE_CONF)).toBe(release('dovecot/boomail.d/65-boomail-safe-senders.conf'))
    expect(read(DMARC)).toBe(release('rspamd/boomail-dmarc.lua'))
    for (const p of [SITE, RULE]) expect(exists(p.replace(/\.sieve$/, '.svbin')), p).toBe(true)
    // The config before Dovecot reloads; each script compiled to a scratch file before it is installed.
    expect(calls()).toMatch(/^doveconf -c \S+ -n\nsystemctl reload dovecot\nsievec \S+\/boomail-safe-site\.sieve \S+\/check\.svbin\nsievec \S+global\/boomail-safe-site\.sieve\nsievec \S+10-spam-safe-senders\.sieve \S+\/check\.svbin\nsievec \S+before\.d\/10-spam\.sieve\nrspamadm configtest\nsystemctl reload rspamd$/m)
    expect(r.out).toMatch(/After a change, run this again:\n {2}\S+stage\.sh safe-senders/)
    expect(r.out).toMatch(/To undo: \S+stage\.sh rollback safe-senders/)
    // Not part of all.
    expect(read('etc/dovecot/dovecot.conf')).not.toContain('safe')
  })

  it('safe-senders rewrites the site script after the list changes, and refuses a bad line before any change', () => {
    cutover()
    expect(stage(['safe-senders']).status).toBe(0)
    fs.appendFileSync(path.join(root, LIST), 'Ann <ANN@Example.com>   # the accountant\n\nfriends.example\n@Example.org\n')
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    let r = stage(['safe-senders'])
    expect(r.status, r.out).toBe(0)
    expect(read(SITE)).toContain('if address :all :is "from" ["ann@example.com"] { set "boomail_safe" "1"; }')
    expect(read(SITE)).toContain('if address :domain :is "from" ["friends.example", "example.org"] { set "boomail_safe" "1"; }')
    expect(r.out).toContain('before.d/10-spam.sieve is up to date')
    expect(calls()).not.toMatch(/^sievec \S+before\.d\/10-spam\.sieve$/m)
    // Safe to run twice.
    const before = snapshot()
    expect(stage(['safe-senders']).status).toBe(0)
    const after = snapshot()
    expect(Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]).every(k => k.startsWith('root/boomail-backup/stage-'))).toBe(true)
    // A bad line: named with its number, and nothing changes.
    fs.appendFileSync(path.join(root, LIST), 'not an address\n')
    const was = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    r = stage(['safe-senders'])
    expect(r.status).not.toBe(0)
    expect(r.out).toMatch(/safe-senders\.txt:11: not an address or a domain: not an address/)
    expect(r.out).toContain('Nothing was changed.')
    const now = snapshot()
    expect(Object.keys({ ...was, ...now }).filter(k => was[k] !== now[k]).every(k => k.startsWith('root/boomail-backup/stage-'))).toBe(true)
    expect(calls()).not.toMatch(/^(systemctl|doveconf|sievec|rspamadm)/m)
  })

  it('rollback safe-senders puts back the plain rule and removes what the step added, keeping an edited list', () => {
    cutover()
    expect(stage(['safe-senders']).status).toBe(0)
    // What Dovecot writes at deliveries: per-user binaries of the rule.
    fs.mkdirSync(path.join(root, 'var/spool/vmail/example.com/sieve/.boomail-bin/test'), { recursive: true })
    fs.appendFileSync(path.join(root, LIST), 'ann@example.com\n')
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    let r = stage(['rollback', 'safe-senders'])
    expect(r.status, r.out).toBe(0)
    expect(read(RULE)).toBe(PLAIN)
    for (const p of [SAFE_CONF, 'etc/dovecot/sieve/global', DMARC, 'var/spool/vmail/example.com/sieve/.boomail-bin']) expect(exists(p), p).toBe(false)
    expect(exists('var/spool/vmail/example.com/sieve')).toBe(true)
    expect(calls()).toMatch(/^sievec \S+before\.d\/10-spam\.sieve\n(.*\n)*doveconf -c \S+ -n\nsystemctl reload dovecot\n(.*\n)*rspamadm configtest\nsystemctl reload rspamd$/m)
    expect(r.out).toContain('keeping ' + path.join(root, LIST) + ': it has your list')
    expect(exists('etc/dovecot/boomail.d/60-boomail-lmtp-sieve.conf')).toBe(true)
    // An untouched list goes with the rest.
    expect(stage(['safe-senders']).status).toBe(0)
    fs.writeFileSync(path.join(root, LIST), release('safe-senders.txt.example'))
    r = stage(['rollback', 'safe-senders'])
    expect(r.status).toBe(0)
    expect(exists(LIST)).toBe(false)
  })

  it('safe-senders refuses a server before the cutover', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    let r = stage(['safe-senders'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('60-boomail-lmtp-sieve.conf is missing: do cutover step 5 first')
    fs.copyFileSync(path.join(DEPLOY, 'dovecot/boomail.d/60-boomail-lmtp-sieve.conf'), path.join(root, 'etc/dovecot/boomail.d/60-boomail-lmtp-sieve.conf'))
    r = stage(['safe-senders'])
    expect(r.out).toContain('10-spam.sieve is missing: do cutover step 4 first')
    for (const p of [LIST, SAFE_CONF, DMARC]) expect(exists(p), p).toBe(false)
  })

  it('safe-senders installs no Sieve script sievec rejects, and prints the rollback', () => {
    cutover()
    const r = stage(['safe-senders'], { SHIM_FAIL: 'sievec' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('FAIL: sievec rejects')
    expect(r.out).toContain('STOPPED at step "safe-senders". Nothing was undone.')
    expect(read(RULE)).toBe(PLAIN)
    expect(exists(SITE)).toBe(false)
    expect(calls()).not.toContain('systemctl reload rspamd')
    expect(printedRollback(r.out).status).toBe(0)
    expect(exists(SAFE_CONF)).toBe(false)
    expect(read(RULE)).toBe(PLAIN)
  })

  it('safe-senders never reloads Dovecot when doveconf fails, and installs no script', () => {
    cutover()
    const r = stage(['safe-senders'], { SHIM_FAIL: 'doveconf' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('The edited Dovecot config is on disk but NOT loaded.')
    expect(calls()).not.toMatch(/^(systemctl reload dovecot|sievec)/m)
    expect(read(RULE)).toBe(PLAIN)
    expect(printedRollback(r.out).status).toBe(0)
    expect(exists(SAFE_CONF)).toBe(false)
  })

  // -- the assistant (phase 4) -----------------------------------------------------------------

  const SECRET = 'etc/boomail/secret'
  const AI_JSON = 'etc/boomail/ai.json'
  const DROPIN = 'etc/systemd/system/boomail.service.d/50-boomail-ai.conf'
  const AI_RECORD = 'root/boomail-backup/ai-before.txt'
  const TEMPLATE = fs.readFileSync(path.join(DEPLOY, 'ai.json.example'), 'utf8')
  const rendered = id => TEMPLATE.replace('"authservId": ""', `"authservId": "${id}"`)
  // What the chown and chgrp stand-ins recorded for a file.
  const owner = p => fs.readFileSync(path.join(state, 'owner' + path.join(root, p).replaceAll('/', '_')), 'utf8').trim()
  const group = p => fs.readFileSync(path.join(state, 'group' + path.join(root, p).replaceAll('/', '_')), 'utf8').trim()
  const unchangedBut = (before, after, prefix = 'root/boomail-backup/stage-') =>
    Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]).every(k => k.startsWith(prefix))

  it('ai is not part of all; it creates the secret, installs ai.json and the drop-in, and restarts boomail', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    for (const p of [SECRET, AI_JSON, DROPIN]) expect(exists(p), p).toBe(false)
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = stage(['ai'])
    expect(r.status, r.out).toBe(0)
    // The secret: 32 bytes, boomail's, 0600.
    expect(fs.statSync(path.join(root, SECRET)).size).toBe(32)
    expect(mode(SECRET)).toBe(0o600)
    expect(owner(SECRET)).toBe('boomail')
    expect(exists(SECRET + '.new')).toBe(false)
    // ai.json: the template with Postfix's myhostname as authservId, root:boomail 0640.
    expect(read(AI_JSON)).toBe(rendered('mail.example.com'))
    expect(mode(AI_JSON)).toBe(0o640)
    expect(group(AI_JSON)).toBe('boomail')
    expect(read(DROPIN)).toBe(fs.readFileSync(path.join(DEPLOY, 'systemd/boomail-ai.conf'), 'utf8'))
    expect(read(AI_RECORD)).toBe('secret created\nai.json created\n')
    // daemon-reload for the drop-in, then a restart: boomail reads all three at start.
    expect(calls()).toMatch(/^systemctl daemon-reload\n(.*\n)*systemctl is-active --quiet boomail\nsystemctl restart boomail$/m)
    expect(r.out).toContain(`ok: ${root}/${AI_JSON}: AI on, 3 models (default meta/muse-ember)`)
    expect(r.out).toContain('Never delete or replace')
    expect(r.out).toMatch(/To undo: \S+stage\.sh rollback ai/)

    // Safe to run twice: nothing changes and boomail is not restarted.
    const secret = fs.readFileSync(path.join(root, SECRET))
    const before = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const again = stage(['ai'])
    expect(again.status, again.out).toBe(0)
    expect(unchangedBut(before, snapshot())).toBe(true)
    expect(fs.readFileSync(path.join(root, SECRET)).equals(secret)).toBe(true)
    expect(calls()).not.toMatch(/^(systemctl (restart|daemon-reload)|chown|chgrp)/m)
    expect(again.out).toContain('exists; it is never replaced')
    expect(again.out).toContain('exists; keeping it (your edits stay)')
  })

  it('ai never replaces an existing secret, keeps an edited ai.json, and checks it on every run', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const mine = Buffer.alloc(32, 7)
    fs.writeFileSync(path.join(root, SECRET), mine, { mode: 0o644 })
    fs.chmodSync(path.join(root, SECRET), 0o644)
    let r = stage(['ai'])
    expect(r.status, r.out).toBe(0)
    expect(fs.readFileSync(path.join(root, SECRET)).equals(mine)).toBe(true)
    expect(mode(SECRET)).toBe(0o600)
    expect(read(AI_RECORD)).toMatch(/^secret \d+:\d+ 644\nai\.json created\n$/)

    // AI off for everyone: the edit stays, and the check passes.
    fs.writeFileSync(path.join(root, AI_JSON), read(AI_JSON).replace('"enabled": true', '"enabled": false'))
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    r = stage(['ai'])
    expect(r.status, r.out).toBe(0)
    expect(read(AI_JSON)).toContain('"enabled": false')
    expect(r.out).toContain('AI off, 3 models')
    expect(r.out).toContain('systemctl restart boomail')   // printed as the next thing to do
    expect(calls()).not.toMatch(/^systemctl restart boomail$/m)

    // A bad edit: refused, nothing changes.
    fs.writeFileSync(path.join(root, AI_JSON), '{ "enabled": true, "models": [] }\n')
    const before = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    r = stage(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain(`${root}/${AI_JSON}: models: `)
    expect(r.out).toContain('Nothing was changed.')
    expect(unchangedBut(before, snapshot())).toBe(true)
    expect(calls()).not.toMatch(/^(systemctl|chown|chgrp)/m)

    // Rollback: the secret gets its old mode back and stays; the edited ai.json stays.
    r = stage(['rollback', 'ai'])
    expect(r.status, r.out).toBe(0)
    expect(fs.readFileSync(path.join(root, SECRET)).equals(mine)).toBe(true)
    expect(mode(SECRET)).toBe(0o644)
    expect(exists(AI_JSON)).toBe(true)
    expect(r.out).toContain('it has your edits')
    expect(exists(DROPIN)).toBe(false)
    expect(exists(AI_RECORD)).toBe(false)
  })

  it('ai works when run from /opt/boomail/current, a symlink, as the runbook says', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const current = path.join(root, 'opt/boomail/current/deploy/stage.sh')
    const r = spawnSync('bash', [current, 'ai'], { env: env(), encoding: 'utf8' })
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(read(AI_JSON)).toBe(rendered('mail.example.com'))
    expect(r.stdout).toContain('AI on, 3 models')
  })

  it('ai allows exactly the resolvers in a denied range, follows resolv.conf changes, and rolls back', () => {
    const DNS = 'etc/systemd/system/boomail.service.d/51-boomail-ai-dns.conf'
    const resolv = text => fs.writeFileSync(path.join(root, 'etc/resolv.conf'), text)
    expect(stage(['all', tarball]).status).toBe(0)
    // Loopback and public resolvers need nothing.
    resolv('nameserver 127.0.0.53\nnameserver 1.1.1.1\nnameserver 2606:4700::1111\n')
    expect(stage(['ai']).status).toBe(0)
    expect(exists(DNS)).toBe(false)
    const show = key => spawnSync(path.join(bin, 'systemctl'), ['show', 'boomail', '-p', key, '--value'], { env: env(), encoding: 'utf8' }).stdout.trim()
    expect(show('IPAddressAllow')).toBe('127.0.0.0/8 ::1/128')
    expect(show('IPAddressDeny')).toBe('169.254.0.0/16 fe80::/64 224.0.0.0/4 ff00::/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 fc00::/7')

    // A LAN and a link-local resolver: allowed by address, the public one not listed.
    resolv('# dhcp\nnameserver 192.168.1.1\nnameserver 1.1.1.1\nnameserver fe80::1%eth0\nsearch example.com\n')
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    let r = stage(['ai'])
    expect(r.status, r.out).toBe(0)
    expect(read(DNS)).toMatch(/^\[Service\]\nIPAddressAllow=192\.168\.1\.1 fe80::1$/m)
    expect(mode(DNS)).toBe(0o644)
    expect(show('IPAddressAllow')).toBe('127.0.0.0/8 ::1/128 192.168.1.1/32 fe80::1/128')
    expect(calls()).toMatch(/^systemctl daemon-reload\n(.*\n)*systemctl restart boomail$/m)
    // Safe to run twice.
    const before = snapshot()
    expect(stage(['ai']).status).toBe(0)
    expect(unchangedBut(before, snapshot())).toBe(true)

    // The resolver moves to loopback: the DNS drop-in goes.
    resolv('nameserver 127.0.0.53\n')
    expect(stage(['ai']).status).toBe(0)
    expect(exists(DNS)).toBe(false)

    resolv('nameserver 10.0.0.2\n')
    expect(stage(['ai']).status).toBe(0)
    expect(exists(DNS)).toBe(true)
    r = stage(['rollback', 'ai'])
    expect(r.status, r.out).toBe(0)
    expect(exists(DNS)).toBe(false)
    expect(exists('etc/systemd/system/boomail.service.d')).toBe(false)
    expect(show('IPAddressDeny')).toBe('0.0.0.0/0 ::/0')
  })

  it('ai refuses a secret shorter than 32 bytes, before any change', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    fs.writeFileSync(path.join(root, SECRET), 'short\n')
    const before = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = stage(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('is not a file of at least 32 bytes. stage.sh never replaces it')
    expect(unchangedBut(before, snapshot())).toBe(true)
    expect(read(SECRET)).toBe('short\n')
    expect(calls()).not.toMatch(/^(systemctl|chown|chgrp)/m)
  })

  it('ai takes --authserv-id, and stops before any change when the result fails the check', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const before = snapshot()
    let r = stage(['ai', '--authserv-id', 'bad id!'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('authservId')
    expect(r.out).toContain('Nothing was changed.')
    expect(unchangedBut(before, snapshot())).toBe(true)
    expect(stage(['ai', '--bogus']).status).not.toBe(0)
    r = stage(['ai', '--authserv-id=mx.example.org'])
    expect(r.status, r.out).toBe(0)
    expect(read(AI_JSON)).toBe(rendered('mx.example.org'))
    // Ignored once the file exists: the file is the place to change it.
    r = stage(['ai', '--authserv-id', 'other.example.org'])
    expect(r.status, r.out).toBe(0)
    expect(r.out).toContain('--authserv-id is ignored')
    expect(read(AI_JSON)).toBe(rendered('mx.example.org'))
  })

  it('rollback ai removes exactly what it added, but keeps a secret that saved keys need', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const before = snapshot()
    expect(stage(['ai']).status).toBe(0)
    let r = stage(['rollback', 'ai'])
    expect(r.status, r.out).toBe(0)
    expect(unchangedBut(before, snapshot())).toBe(true)
    expect(calls()).toMatch(/^systemctl daemon-reload$/m)

    // A user saved a key: the secret stays, and the rollback says why.
    expect(stage(['ai']).status).toBe(0)
    const key = path.join(root, 'var/lib/boomail/users/ann@example.org/ai/key.enc')
    fs.mkdirSync(path.dirname(key), { recursive: true })
    fs.writeFileSync(key, '{}')
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    r = stage(['rollback', 'ai'])
    expect(r.status, r.out).toBe(0)
    expect(exists(SECRET)).toBe(true)
    expect(r.out).toContain('keeping ' + path.join(root, SECRET) + ': 1 saved AI key(s) need it')
    for (const p of [AI_JSON, DROPIN, AI_RECORD]) expect(exists(p), p).toBe(false)
    expect(calls()).toMatch(/^systemctl restart boomail$/m)
  })

  it('ai refuses an env file that moves the secret or ai.json', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    fs.appendFileSync(path.join(root, 'etc/boomail/boomail.env'), 'NUXT_AI_SECRET_FILE=/srv/secret\n')
    const r = stage(['ai'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('sets NUXT_AI_SECRET_FILE to another path')
    expect(exists(SECRET)).toBe(false)
  })

  it('changes nothing in a dry run of ai and imap-limit', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    const before = snapshot()
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    for (const cmd of [['ai'], ['imap-limit'], ['rollback', 'ai'], ['rollback', 'imap-limit']]) {
      const r = stage(['--dry-run', ...cmd])
      expect(r.status, r.out).toBe(0)
    }
    expect(snapshot()).toEqual(before)
    expect(calls()).not.toMatch(/^(systemctl|chown|chgrp|doveconf)/m)
  })

  // -- optional: the IMAP connection limit -----------------------------------------------------

  const LIMIT = 'etc/dovecot/boomail.d/40-boomail-imap-limit.conf'

  it('imap-limit is not part of all; it writes the limit, reloads Dovecot after doveconf, and rolls back', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    expect(exists(LIMIT)).toBe(false)
    const conf = read('etc/dovecot/dovecot.conf')
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    let r = stage(['imap-limit'])
    expect(r.status, r.out).toBe(0)
    expect(read(LIMIT)).toMatch(/^protocol imap \{\n {2}mail_max_userip_connections = 20\n\}$/m)
    expect(calls()).toMatch(/^doveconf -c \S+ -n\nsystemctl reload dovecot$/m)
    expect(calls()).not.toMatch(/^systemctl restart dovecot$/m)
    expect(read('etc/dovecot/dovecot.conf')).toBe(conf)
    // Safe to run twice; another value replaces the file.
    const before = snapshot()
    r = stage(['imap-limit'])
    expect(r.out).toContain('already sets 20')
    expect(unchangedBut(before, snapshot())).toBe(true)
    expect(stage(['imap-limit', '30']).status).toBe(0)
    expect(read(LIMIT)).toContain('mail_max_userip_connections = 30')
    expect(read(LIMIT).match(/mail_max_userip_connections/g)).toHaveLength(1)

    fs.writeFileSync(path.join(state, 'calls.log'), '')
    r = stage(['rollback', 'imap-limit'])
    expect(r.status, r.out).toBe(0)
    expect(exists(LIMIT)).toBe(false)
    expect(calls()).toMatch(/^doveconf -c \S+ -n\nsystemctl reload dovecot$/m)
    expect(exists('etc/dovecot/boomail.d/50-boomail-managesieve.conf')).toBe(true)
  })

  it('imap-limit refuses a bad value and a server where Dovecot does not read boomail.d yet', () => {
    for (const bad of ['5', '1000', 'many']) {
      const r = stage(['imap-limit', bad])
      expect(r.status).not.toBe(0)
      expect(r.out).toContain('a number from 10 to 100')
    }
    const r = stage(['imap-limit'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('Run stage.sh sieve first.')
    expect(exists(LIMIT)).toBe(false)
  })

  it('imap-limit never reloads Dovecot when doveconf fails, and prints the rollback', () => {
    expect(stage(['all', tarball]).status).toBe(0)
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = stage(['imap-limit'], { SHIM_FAIL: 'doveconf' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('STOPPED at step "imap-limit". Nothing was undone.')
    expect(r.out).toContain('The edited Dovecot config is on disk but NOT loaded.')
    expect(calls()).not.toMatch(/^systemctl (reload|restart) dovecot$/m)
    expect(printedRollback(r.out).status).toBe(0)
    expect(exists(LIMIT)).toBe(false)
  })
})
