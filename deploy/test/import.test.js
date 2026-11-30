// Tests for deploy/import.sh. A stand-in node on PATH records the importer's
// arguments; a temp root (BOOMAIL_STAGE_ROOT) holds the server paths.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEPLOY } from './helpers.js'

const SCRIPT = path.join(DEPLOY, 'import.sh')
let tmp, root, bin, users

function env(extra = {}) {
  return { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, BOOMAIL_STAGE_ROOT: root, ...extra }
}
function run(args, extra) {
  const r = spawnSync('bash', [SCRIPT, ...args], { env: env(extra), encoding: 'utf8' })
  return { status: r.status, out: r.stdout + r.stderr }
}
const argsSeen = () => fs.readFileSync(path.join(tmp, 'node-args'), 'utf8').trim().split('\n')
const w = (p, text) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), text) }

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-import-'))
  root = path.join(tmp, 'root')
  bin = path.join(tmp, 'bin')
  fs.mkdirSync(bin)
  // node: record each argument on its own line, print a summary, exit as asked.
  fs.writeFileSync(path.join(bin, 'node'), `#!/bin/bash
printf '%s\\n' "$@" > "${tmp}/node-args"
pwd > "${tmp}/node-cwd"
echo "Imported 2 users: 0 errors"
exit \${NODE_EXIT:-0}
`, { mode: 0o755 })
  w('opt/boomail/releases/boomail-abc1234/tools/migrate/cli.js', '// importer\n')
  fs.symlinkSync(path.join(root, 'opt/boomail/releases/boomail-abc1234'), path.join(root, 'opt/boomail/current'))
  w('var/lib/squirrelmail/data/.keep', '')
  w('etc/boomail/boomail.env', 'NUXT_BACKEND=real\nNUXT_DATA_DIR=/srv/boomail-data\n')
  users = path.join(tmp, 'users.txt')
  fs.writeFileSync(users, '# who\nalice@example.com\nbob@example.org\n')
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('import.sh', () => {
  it('runs the release importer with the server paths, as a dry run when asked', () => {
    const r = run(['--users-file', users, '--dry-run'])
    expect(r.status).toBe(0)
    expect(argsSeen()).toEqual([
      path.join(root, 'opt/boomail/current/tools/migrate/cli.js'),
      '--data-dir', path.join(root, 'var/lib/squirrelmail/data'),
      '--users-file', users,
      '--out', path.join(root, 'srv/boomail-data/users'),
      '--owner', 'boomail',
      '--sieve-dir', path.join(root, 'var/spool/vmail'),
      '--sieve-owner', '1000:1000',
      '--dry-run'
    ])
    expect(fs.readFileSync(path.join(tmp, 'node-cwd'), 'utf8').trim()).toBe(path.join(root, 'opt/boomail/current'))
    expect(r.out).toContain('Imported 2 users: 0 errors')
    expect(r.out).toContain('Dry run done.')
  })

  it('writes only without --dry-run, and passes --force', () => {
    expect(run(['--users-file', users]).status).toBe(0)
    expect(argsSeen()).not.toContain('--dry-run')
    expect(argsSeen()).not.toContain('--force')
    expect(run(['--users-file', users, '--force']).status).toBe(0)
    expect(argsSeen()).toContain('--force')
  })

  it('uses /var/lib/boomail when boomail.env sets no data dir', () => {
    fs.writeFileSync(path.join(root, 'etc/boomail/boomail.env'), 'NUXT_BACKEND=real\n#NUXT_DATA_DIR=/elsewhere\n')
    expect(run(['--users-file', users, '--dry-run']).status).toBe(0)
    expect(argsSeen()).toContain(path.join(root, 'var/lib/boomail/users'))
  })

  it('logs the run and the summary', () => {
    expect(run(['--users-file', users, '--dry-run']).status).toBe(0)
    const logs = fs.readdirSync(path.join(root, 'root/boomail-backup')).filter(f => /^import-\d{8}-\d{6}\.log$/.test(f))
    expect(logs).toHaveLength(1)
    const log = fs.readFileSync(path.join(root, 'root/boomail-backup', logs[0]), 'utf8')
    expect(log).toContain('+ node ')
    expect(log).toContain('Imported 2 users: 0 errors')
  })

  it('reports the importer failing', () => {
    const r = run(['--users-file', users], { NODE_EXIT: '3' })
    expect(r.status).toBe(3)
    expect(r.out).toContain('The importer stopped with status 3.')
  })

  it('needs a users file and the release importer', () => {
    expect(run([]).out).toContain('give --users-file <file>')
    expect(run(['--users-file', path.join(tmp, 'nope.txt')]).out).toContain('no such file')
    fs.rmSync(path.join(root, 'opt/boomail/releases/boomail-abc1234/tools'), { recursive: true })
    expect(run(['--users-file', users, '--dry-run']).out).toContain('cli.js is missing')
    expect(fs.existsSync(path.join(tmp, 'node-args'))).toBe(false)
  })

  it('refuses to run without root on the real file system', () => {
    if (process.getuid() === 0) return
    const r = run(['--users-file', users, '--dry-run'], { BOOMAIL_STAGE_ROOT: '' })
    expect(r.status).not.toBe(0)
    expect(r.out).toContain('run this as root')
    expect(fs.existsSync(path.join(tmp, 'node-args'))).toBe(false)
  })
})
