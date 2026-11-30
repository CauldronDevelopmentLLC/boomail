// Tests for deploy/deploy.sh. A stand-in ssh runs the "remote" commands here,
// against a temp server root (BOOMAIL_DEPLOY_REMOTE_ROOT), and a stand-in
// rsync copies into it. npm and npx stand-ins fail if anything calls them.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEPLOY, writeShims, makeRelease, snapshot } from './helpers.js'

const SCRIPT = path.join(DEPLOY, 'deploy.sh')
let tmp, rr, bin, state, releases

function env(extra = {}) {
  return {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: process.env.HOME,
    BOOMAIL_DEPLOY_REMOTE_ROOT: rr,
    BOOMAIL_RELEASES_DIR: releases,
    BOOMAIL_DEPLOY_WAIT: '0',
    BOOMAIL_STAGE_WAIT: '0',
    SHIM_STATE: state,
    SHIM_FAIL: '',
    ...extra
  }
}

function deploy(args, extra, input = '') {
  const r = spawnSync('bash', [SCRIPT, ...args], { env: env(extra), encoding: 'utf8', input })
  return { status: r.status, out: r.stdout + r.stderr }
}

const calls = () => (fs.existsSync(path.join(state, 'calls.log')) ? fs.readFileSync(path.join(state, 'calls.log'), 'utf8') : '')
const current = () => path.basename(fs.readlinkSync(path.join(rr, 'opt/boomail/current')))

// A server that already runs boomail-0000001 through stage.sh.
function setUpServer() {
  const relDir = path.join(rr, 'opt/boomail/releases')
  const old = makeRelease(tmp, path.join(tmp, 'old'), '0000001')
  fs.mkdirSync(relDir, { recursive: true })
  spawnSync('tar', ['-xzf', old, '-C', relDir])
  fs.symlinkSync(path.join(relDir, 'boomail-0000001'), path.join(rr, 'opt/boomail/current'))
  fs.mkdirSync(path.join(rr, 'etc/systemd/system'), { recursive: true })
  fs.writeFileSync(path.join(rr, 'etc/systemd/system/boomail.service'), '[Unit]\n')
  fs.writeFileSync(path.join(state, 'active-boomail'), '')
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-deploy-'))
  rr = path.join(tmp, 'server')
  bin = path.join(tmp, 'bin')
  state = path.join(tmp, 'state')
  releases = path.join(tmp, 'releases')
  for (const d of [rr, bin, state, releases]) fs.mkdirSync(d)
  writeShims(bin)
  // Two releases: def5678 is the newest by mtime, though it sorts last by name too,
  // so make the older one sort last instead.
  const newer = makeRelease(tmp, releases, 'def5678')
  const older = makeRelease(tmp, releases, 'fff0000')
  const t = Date.now() / 1000
  fs.utimesSync(older, t - 3600, t - 3600)
  fs.utimesSync(newer, t, t)
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('deploy.sh', () => {
  it('installs the newest release, restarts boomail and never runs npm', () => {
    setUpServer()
    const r = deploy(['root@host.example'])
    expect(r.out).toContain('boomail-def5678.tar.gz (the newest)')
    expect(r.status).toBe(0)
    expect(current()).toBe('boomail-def5678')
    expect(fs.existsSync(path.join(rr, 'opt/boomail/releases/boomail-def5678.tar.gz'))).toBe(true)
    expect(r.out).toContain('Old: boomail-0000001  New: boomail-def5678')
    expect(r.out).toMatch(/^Rollback: ssh root@host\.example '.*\/opt\/boomail\/current\/deploy\/stage\.sh rollback release'$/m)
    expect(r.out).toMatch(/^Run check\.sh to verify: ssh root@host\.example '.*\/opt\/boomail\/current\/deploy\/check\.sh'$/m)
    const c = calls()
    expect(c).toMatch(/^rsync -a -e ssh \S+boomail-def5678\.tar\.gz root@host\.example:/m)
    expect(c).toContain('systemctl restart boomail')
    expect(c).not.toMatch(/^(npm|npx) /m)
    expect(c).not.toMatch(/sha256sum/)
    // Deploying runs no result checks: no curl, ss, journalctl or postmap, and no check.sh.
    expect(c).not.toMatch(/^(curl|ss|journalctl|postmap) /m)
    expect(c).not.toContain('check.sh')
  })

  it('installs the release named on the command line', () => {
    setUpServer()
    const r = deploy(['host.example', path.join(releases, 'boomail-fff0000.tar.gz')])
    expect(r.status).toBe(0)
    expect(current()).toBe('boomail-fff0000')
  })

  it('passes --ssh-opts to ssh and rsync', () => {
    setUpServer()
    expect(deploy(['--ssh-opts', '-p 2222', 'host.example']).status).toBe(0)
    expect(calls()).toMatch(/^ssh -p 2222 host\.example /m)
    expect(calls()).toMatch(/^rsync -a -e ssh -p 2222 /m)
  })

  it('changes nothing and contacts nothing in a dry run', () => {
    setUpServer()
    const before = snapshot(rr)
    const r = deploy(['--dry-run', 'root@host.example'])
    expect(r.status).toBe(0)
    expect(snapshot(rr)).toEqual(before)
    expect(calls()).toBe('')
    expect(r.out).toMatch(/^\+ rsync -a -e /m)
    expect(r.out).toMatch(/^\+ ssh root@host\.example '.*stage\.sh release \S+boomail-def5678\.tar\.gz'$/m)
    expect(r.out).toContain('Dry run: nothing changed.')
  })

  it('says to run npm run release when there is no release', () => {
    fs.rmSync(releases, { recursive: true })
    fs.mkdirSync(releases)
    const r = deploy(['root@host.example'])
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('Run "npm run release" first.')
    expect(calls()).toBe('')
  })

  it('does not check the result or roll back when boomail would not answer', () => {
    setUpServer()
    const r = deploy(['root@host.example'], { SHIM_FAIL: 'curl' })
    expect(r.status).toBe(0)
    expect(current()).toBe('boomail-def5678')
    expect(calls()).not.toMatch(/^(curl|journalctl) /m)
    expect(calls()).not.toMatch(/rollback/)
    // The printed rollback switches back when someone decides to.
    const line = r.out.split('\n').find(l => l.startsWith('Rollback: '))
    const back = spawnSync('bash', ['-c', line.slice('Rollback: '.length)], { env: env(), encoding: 'utf8' })
    expect(back.status).toBe(0)
    expect(current()).toBe('boomail-0000001')
  })

  it('stops a first install after unpacking and says to run stage.sh all', () => {
    const r = deploy(['root@host.example'])
    expect(r.status).toBe(3)
    expect(r.out).toContain('boomail is not set up on root@host.example yet')
    expect(r.out).toMatch(/deploy\/stage\.sh all \S+boomail-def5678\.tar\.gz$/m)
    expect(fs.existsSync(path.join(rr, 'opt/boomail/releases/boomail-def5678/deploy/stage.sh'))).toBe(true)
    expect(fs.existsSync(path.join(rr, 'opt/boomail/current'))).toBe(false)
  })

  it('runs stage.sh all with --first', () => {
    const r = deploy(['--dry-run', '--first', 'root@host.example'])
    expect(r.status).toBe(0)
    expect(r.out).toMatch(/stage\.sh all \S+boomail-def5678\.tar\.gz'$/m)
    expect(deploy(['--sites', 'example.com', 'root@host.example']).out).toContain('unknown option: --sites')
    expect(deploy(['--check-site', 'example.com', 'root@host.example']).out).toContain('unknown option: --check-site')
  })

  it('installs without asking, even with no terminal', () => {
    setUpServer()
    const r = deploy(['root@host.example'])
    expect(r.status).toBe(0)
    expect(r.out).not.toMatch(/\[y\/N\]|--yes/)
    expect(calls()).toMatch(/^rsync/m)
  })

  it('does nothing when the server already runs that release', () => {
    setUpServer()
    expect(deploy(['root@host.example']).status).toBe(0)
    fs.writeFileSync(path.join(state, 'calls.log'), '')
    const r = deploy(['root@host.example'])
    expect(r.status).toBe(0)
    expect(r.out).toContain('already runs boomail-def5678. Nothing to do.')
    expect(calls()).not.toMatch(/^rsync/m)
  })

  it('names no real host', () => {
    expect(fs.readFileSync(SCRIPT, 'utf8')).not.toMatch(/@(?!host\.example)[a-z0-9-]+\.[a-z]{2,}/i)
  })
})
