// Plans and writes one user's output: prefs files and the Sieve script.
// planUser() decides every step and touches nothing; applyPlan() does it.
// A dry run prints the plan. Steps:
//   { op: 'mkdir', path, mode, owner }
//   { op: 'write', path, text, mode, owner }
//   { op: 'backup', path, to }        rename an existing file or link
//   { op: 'symlink', path, target, owner }
//
// Prefs (plan #spec-prefs): <out>/<address>/prefs.json, filters.json and
// import.log, mode 0640, directory 0750, owner --owner (chown as root only).
// Sieve (deploy/dovecot/boomail.d/50-boomail-managesieve.conf):
//   <sieve-dir>/<domain>/sieve/<user>/boomail.sieve   the script, mode 0600
//   <sieve-dir>/<domain>/sieve/<user>.sieve           active link -> <user>/boomail.sieve

import {
  chmodSync, chownSync, existsSync, lchownSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

export const PREFS_FILE_MODE = 0o640
export const PREFS_DIR_MODE = 0o750
export const SIEVE_FILE_MODE = 0o600
export const SIEVE_DIR_MODE = 0o700
export const SCRIPT_FILE = 'boomail.sieve'

// 20261116T012233Z: sorts by time and is safe in a file name.
export const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

// --owner and --sieve-owner: "name", "name:group", "uid:gid" or "uid".
// Names come from passwd and group files. A bare name uses the group of the
// same name, else the user's primary group.
export function resolveOwner(spec, { passwd = '/etc/passwd', group = '/etc/group' } = {}) {
  const [u, g] = String(spec).split(':')
  const table = file => {
    try {
      return readFileSync(file, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(':'))
    } catch { return [] }
  }
  let uid, gid
  if (/^\d+$/.test(u)) uid = Number(u)
  else {
    const row = table(passwd).find(r => r[0] === u)
    if (!row) throw new Error(`No user "${u}" for the owner ${spec}.`)
    uid = Number(row[2])
    gid = Number(row[3])
  }
  const gname = g ?? (/^\d+$/.test(u) ? undefined : u)
  if (gname !== undefined) {
    if (/^\d+$/.test(gname)) gid = Number(gname)
    else {
      const row = table(group).find(r => r[0] === gname)
      if (row) gid = Number(row[2])
      else if (g !== undefined) throw new Error(`No group "${gname}" for the owner ${spec}.`)
    }
  }
  if (gid === undefined) gid = uid
  return { uid, gid, spec: String(spec) }
}

// sievec on PATH, or null.
export function findOnPath(name, pathEnv = process.env.PATH ?? '') {
  for (const dir of pathEnv.split(delimiter)) {
    if (dir && existsSync(join(dir, name))) return join(dir, name)
  }
  return null
}

// Compile a script with sievec into a temp dir. Never writes next to the
// target. Returns { ok, output }.
export function sievecCompiler(sievec) {
  return text => {
    const dir = mkdtempSync(join(tmpdir(), 'boomail-sievec-'))
    try {
      const src = join(dir, 'boomail.sieve')
      writeFileSync(src, text, { mode: 0o600 })
      const r = spawnSync(sievec, [src, join(dir, 'boomail.svbin')], { encoding: 'utf8' })
      const output = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim()
      return { ok: r.status === 0 && !r.error, output }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

const lexists = p => { try { lstatSync(p); return true } catch { return false } }

// Plan one user. r is an importUser() result.
//   out        prefs users dir, or undefined for no prefs output
//   sieveDir   vmail root, or undefined for no Sieve output
//   generate   rules -> script text (filters' generator)
//   compile    optional text -> { ok, output }
// Returns { steps, notes, failed }. notes are lines for the report.
export function planUser(r, { out, sieveDir, force = false, owner, sieveOwner, generate, compile, now = stamp(), logText } = {}) {
  const steps = [], notes = []
  let failed = null
  if (!r.found) return { steps, notes, failed: 'no SquirrelMail profile' }

  if (out) {
    const dir = join(out, r.address)
    const prefsPath = join(dir, 'prefs.json')
    if (existsSync(prefsPath) && !force) {
      notes.push(`prefs: ${prefsPath} exists (saved in boomail?); kept it. Use --force to replace it.`)
    } else {
      if (!existsSync(dir)) steps.push({ op: 'mkdir', path: dir, mode: PREFS_DIR_MODE, owner })
      if (existsSync(prefsPath)) steps.push({ op: 'backup', path: prefsPath, to: `${prefsPath}.bak-${now}` })
      const file = (name, text) => steps.push({ op: 'write', path: join(dir, name), text, mode: PREFS_FILE_MODE, owner })
      file('prefs.json', JSON.stringify(r.doc, null, 2) + '\n')
      file('filters.json', JSON.stringify({ rules: r.rules }, null, 2) + '\n')
      file('import.log', logText ?? `${r.log.join('\n')}\n`)
    }
  }

  if (sieveDir) {
    const [local, domain] = [r.address.slice(0, r.address.lastIndexOf('@')), r.address.slice(r.address.lastIndexOf('@') + 1)]
    const domainDir = join(sieveDir, domain)
    const sdir = join(domainDir, 'sieve')
    const udir = join(sdir, local)
    const script = join(udir, SCRIPT_FILE)
    const link = join(sdir, `${local}.sieve`)
    const target = `${local}/${SCRIPT_FILE}`
    if (!generate) throw new Error('No Sieve generator.')
    const text = generate(r.rules)
    if (compile) {
      const c = compile(text)
      if (!c.ok) failed = `sievec failed: ${c.output.split('\n').slice(0, 5).join(' | ')}`
      else notes.push(`sieve: compiled with sievec (${r.rules.length} rules)`)
    } else {
      notes.push('sieve: sievec not found; script not compiled')
    }
    if (!existsSync(domainDir)) failed ??= `no mail directory ${domainDir}`
    if (!failed) {
      const sieveSteps = []
      let blocked = false
      if (!existsSync(sdir)) sieveSteps.push({ op: 'mkdir', path: sdir, mode: SIEVE_DIR_MODE, owner: sieveOwner })
      if (!existsSync(udir)) sieveSteps.push({ op: 'mkdir', path: udir, mode: SIEVE_DIR_MODE, owner: sieveOwner })

      let writeScript = true
      if (existsSync(script)) {
        if (readFileSync(script, 'utf8') === text) {
          writeScript = false
          notes.push(`sieve: ${script} is already up to date`)
        } else if (force) {
          sieveSteps.push({ op: 'backup', path: script, to: `${script}.bak-${now}` })
        } else {
          blocked = true
          notes.push(`sieve: ${script} exists and differs (saved in boomail?); kept it. Use --force to replace it.`)
        }
      }
      if (writeScript) sieveSteps.push({ op: 'write', path: script, text, mode: SIEVE_FILE_MODE, owner: sieveOwner })

      let linkOk = false
      if (lexists(link)) {
        const st = lstatSync(link)
        if (st.isSymbolicLink() && readlinkSync(link) === target) linkOk = true
        else if (force) sieveSteps.push({ op: 'backup', path: link, to: `${link}.bak-${now}` })
        else {
          blocked = true
          notes.push(`sieve: ${link} is a different active script; kept it. Use --force to replace it.`)
        }
      }
      if (!linkOk) sieveSteps.push({ op: 'symlink', path: link, target, owner: sieveOwner })

      if (blocked) notes.push('sieve: nothing written for this user')
      else steps.push(...sieveSteps)
    }
  }
  return { steps, notes, failed }
}

const MODE = m => '0' + m.toString(8)
const who = o => (o ? ` ${o.spec}` : '')

export function describeStep(s) {
  switch (s.op) {
    case 'mkdir': return `mkdir ${s.path} (${MODE(s.mode)}${who(s.owner)})`
    case 'write': return `write ${s.path} (${MODE(s.mode)}${who(s.owner)}, ${Buffer.byteLength(s.text)} bytes)`
    case 'backup': return `back up ${s.path} -> ${s.to}`
    case 'symlink': return `link ${s.path} -> ${s.target}${who(s.owner)}`
    default: return s.op
  }
}

// Do the steps. chown only as root (or when chown is forced for tests).
export function applyPlan(steps, { isRoot = process.getuid?.() === 0, chown = chownSync, lchown = lchownSync } = {}) {
  const own = (p, o, link = false) => { if (o && isRoot) (link ? lchown : chown)(p, o.uid, o.gid) }
  for (const s of steps) {
    if (s.op === 'mkdir') {
      mkdirSync(s.path, { mode: s.mode })
      chmodSync(s.path, s.mode)
      own(s.path, s.owner)
    } else if (s.op === 'write') {
      const tmp = `${s.path}.tmp-${process.pid}`
      writeFileSync(tmp, s.text, { mode: s.mode })
      chmodSync(tmp, s.mode)
      own(tmp, s.owner)
      renameSync(tmp, s.path)
    } else if (s.op === 'backup') {
      renameSync(s.path, s.to)
    } else if (s.op === 'symlink') {
      symlinkSync(s.target, s.path)
      own(s.path, s.owner, true)
    }
  }
}
