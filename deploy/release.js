#!/usr/bin/env node
// Build a staging release from the commit at HEAD.
//
//   npm run release                      check, build and pack HEAD
//   npm run release -- --skip-ci         skip `npm run ci` (say why in the release notes)
//   npm run release -- --link-modules    copy this checkout's node_modules instead of `npm ci`
//                                        (only when the dependencies and the lockfile match HEAD)
//   npm run release -- --keep            keep the temp build directory
//
// Steps:
//   1. `git archive HEAD` into a temp directory, so uncommitted files never ship.
//   2. `npm ci` there (or copy node_modules with --link-modules). node_modules sits
//      inside the export, never a symlink, so no build path points outside it.
//   3. `npm run ci` there. A failure stops the release unless --skip-ci.
//   4. `nuxt build` with NUXT_APP_BASE_URL=/boomail/ and BOOMAIL_BACKEND=real.
//   5. Drop source maps from .output, then scan it for this machine's home
//      directory, repo path, temp path and user name. Any hit stops the release.
//   6. releases/boomail-<short sha>.tar.gz holding boomail-<short sha>/ with
//      .output/, deploy/, VERSION (sha, date, Node version), and the SquirrelMail
//      importer: tools/migrate/ plus every file it imports (shared/, filter code
//      from layers/), and a package.json whose "imports" map resolves #shared/
//      and #layers/. The importer needs only Node built-ins: release.js refuses
//      any other import, and runs `cli.js --help` from the staged copy. The
//      same goes for deploy/safe-senders-site.js (stage.sh safe-senders),
//      which imports shared/safe-senders.js.
//   7. Print the command that installs it: deploy/deploy.sh <server>
//      (deploy/RUNBOOK.md, staging step 4).
//
// No checksum files: rsync and ssh check the transfer, and gzip has its own CRC.
//
// The temp directory is under $TMPDIR (or the system temp directory).

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const BASE_URL = '/boomail/'
export const SERVER_DIR = '/opt/boomail'

export function parseArgs(argv) {
  const opts = { skipCi: false, linkModules: false, keep: false, help: false }
  const flags = { '--skip-ci': 'skipCi', '--link-modules': 'linkModules', '--keep': 'keep', '--help': 'help', '-h': 'help' }
  for (const a of argv) {
    if (!flags[a]) throw new Error(`Unknown option ${a}. Try --help.`)
    opts[flags[a]] = true
  }
  return opts
}

// Every file under dir, as paths relative to dir with / separators, sorted.
export function listFiles(dir) {
  const out = []
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) out.push(r)
      else if (e.isSymbolicLink()) throw new Error(`The release holds a symlink: ${r}`)
    }
  }
  walk('')
  return out.sort()
}

export function versionText({ sha, shortSha, date, node, skipCi }) {
  return [
    `commit ${sha}`,
    `short ${shortSha}`,
    `built ${date}`,
    `node ${node}`,
    `base ${BASE_URL}`,
    `ci ${skipCi ? 'skipped' : 'passed'}`,
    ''
  ].join('\n')
}

// The commands for deploy/RUNBOOK.md, staging step 4.
export function serverCommands(name) {
  const rel = `${SERVER_DIR}/releases`
  return [
    '# (you) install it on the server (copies, unpacks, switches, checks; rolls back on failure):',
    `deploy/deploy.sh <server> releases/${name}.tar.gz`,
    '',
    '# (root) rollback on the server: switch back to the previous release:',
    `${SERVER_DIR}/current/deploy/stage.sh rollback release`,
    '',
    `# By hand instead: copy releases/${name}.tar.gz to ${rel}/ on the server, then (root):`,
    `tar -xzf ${rel}/${name}.tar.gz -C ${rel} && ${rel}/${name}/deploy/stage.sh release ${rel}/${name}.tar.gz`
  ].join('\n')
}

// The SquirrelMail importer and every file it imports, as paths relative to
// root, found by following its import statements from tools/migrate/cli.js.
// Throws on an npm package: the importer must run on the server with plain Node.
export const IMPORTER_ENTRY = 'tools/migrate/cli.js'
// Other Node scripts the release runs on the server, from deploy/ (stage.sh
// safe-senders, stage.sh ai). They ship with what they import, like the importer.
export const DEPLOY_ENTRIES = ['deploy/safe-senders-site.js', 'deploy/ai-site.js']
export const IMPORT_MAP = { '#shared/*': './shared/*', '#layers/*': './layers/*' }

export function importerFiles(root, entries = [IMPORTER_ENTRY, ...DEPLOY_ENTRIES]) {
  const seen = new Set()
  const walk = rel => {
    if (seen.has(rel)) return
    const file = path.join(root, rel)
    if (!fs.existsSync(file)) throw new Error(`The importer imports a missing file: ${rel}`)
    seen.add(rel)
    const text = fs.readFileSync(file, 'utf8')
    const specs = [...text.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm)]
      .map(m => m[1] || m[2] || m[3])
    for (const spec of specs) {
      if (spec.startsWith('node:')) continue
      let next
      if (spec.startsWith('.')) next = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))
      else if (spec.startsWith('#shared/')) next = 'shared/' + spec.slice('#shared/'.length)
      else if (spec.startsWith('#layers/')) next = 'layers/' + spec.slice('#layers/'.length)
      else throw new Error(`The importer needs ${spec} (in ${rel}); it may use only node: built-ins and repo files.`)
      walk(next)
    }
  }
  for (const entry of entries) walk(entry)
  return [...seen].sort()
}

// Copy the importer (and the deploy/ Node scripts' imports) into the release,
// add a package.json for the import map, and check that each starts there
// with no node_modules.
export function stageImporter(src, stage) {
  const files = importerFiles(src)
  for (const rel of files) {
    fs.mkdirSync(path.dirname(path.join(stage, rel)), { recursive: true })
    fs.copyFileSync(path.join(src, rel), path.join(stage, rel))
  }
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
    name: 'boomail-release', private: true, type: 'module', imports: IMPORT_MAP
  }, null, 2) + '\n')
  const r = spawnSync(process.execPath, [path.join(stage, IMPORTER_ENTRY), '--help'], {
    cwd: os.tmpdir(), encoding: 'utf8', env: { PATH: process.env.PATH }
  })
  if (r.status !== 0) throw new Error(`The importer does not start from the release: ${(r.stderr || r.stdout).trim()}`)
  for (const entry of DEPLOY_ENTRIES) {
    const d = spawnSync(process.execPath, [path.join(stage, entry), '--help'], { cwd: os.tmpdir(), encoding: 'utf8', env: { PATH: process.env.PATH } })
    if (d.status !== 0) throw new Error(`${entry} does not start from the release: ${(d.stderr || d.stdout).trim()}`)
  }
  return files
}

// Server source maps hold build paths and are not needed on the server.
// Remove every .map file and the sourceMappingURL comments that point to them.
export function stripSourceMaps(dir) {
  let removed = 0
  for (const f of listFiles(dir)) {
    const file = path.join(dir, f)
    if (f.endsWith('.map')) {
      fs.rmSync(file)
      removed++
    } else if (/\.(m?js|cjs|css)$/.test(f)) {
      const text = fs.readFileSync(file, 'utf8')
      const clean = text.replace(/\n?\/[/*][#@] sourceMappingURL=\S+?\.map(?: ?\*\/)?[ \t]*$/gm, '')
      if (clean !== text) fs.writeFileSync(file, clean)
    }
  }
  return removed
}

// What must never appear in a release: this machine's home directory, the
// repo path (as given and resolved), the temp build path and the user name.
export function machineNeedles(extra = []) {
  const out = new Set()
  const add = p => { if (p && p.length > 1 && p !== '/') out.add(p) }
  add(os.homedir())
  add(REPO)
  try { add(fs.realpathSync(REPO)) } catch { /* the plain path is there */ }
  for (const p of extra) {
    add(p)
    try { add(fs.realpathSync(p)) } catch { /* removed already */ }
  }
  let user
  try { user = os.userInfo().username } catch { user = process.env.USER || '' }
  // A very short or generic name would match ordinary words; skip those.
  if (user.length >= 4 && !['root', 'user', 'node', 'build', 'admin'].includes(user)) out.add(user)
  return [...out]
}

// Every file under dir that holds one of the needles, as { file, needle }.
export function scanForLeaks(dir, needles) {
  const hits = []
  const bufs = needles.map(n => [n, Buffer.from(n)])
  for (const f of listFiles(dir)) {
    const data = fs.readFileSync(path.join(dir, f))
    for (const [needle, buf] of bufs) {
      if (data.includes(buf)) hits.push({ file: f, needle })
    }
  }
  return hits
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status}).`)
  return r
}

function git(args) {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`)
  return r.stdout.trim()
}

const DEP_FIELDS = ['dependencies', 'devDependencies', 'overrides', 'engines']

export function dependencyFields(pkg) {
  return JSON.stringify(DEP_FIELDS.map(k => pkg[k] || null))
}

// The installed node_modules fit HEAD when the lockfile and the dependency
// fields of package.json match it. Other fields (scripts) may differ.
function sameDependencies() {
  if (git(['status', '--porcelain', '--', 'package-lock.json'])) return false
  const head = JSON.parse(git(['show', 'HEAD:package.json']))
  const now = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
  return dependencyFields(head) === dependencyFields(now)
}

function step(text) {
  console.log(`\n== ${text}`)
}

export function release(opts) {
  const sha = git(['rev-parse', 'HEAD'])
  const shortSha = git(['rev-parse', '--short', 'HEAD'])
  const name = `boomail-${shortSha}`
  const dirty = git(['status', '--porcelain', '--untracked-files=no'])
  if (dirty) console.log('Note: the checkout has uncommitted changes. They are not in the release.')

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-release-'))
  const src = path.join(tmp, 'src')
  const stage = path.join(tmp, name)
  fs.mkdirSync(src)
  try {
    step(`git archive ${shortSha} -> ${src}`)
    const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD'], { cwd: REPO, maxBuffer: 1 << 30 })
    if (archive.status !== 0) throw new Error(`git archive failed: ${archive.stderr}`)
    run('tar', ['-x', '-C', src], { input: archive.stdout, stdio: ['pipe', 'inherit', 'inherit'] })

    if (opts.linkModules) {
      if (!sameDependencies()) throw new Error('--link-modules needs the dependencies and package-lock.json to match HEAD.')
      // A real copy, not a symlink: through a symlink the bundler resolves modules
      // to this checkout's absolute path and writes it into the server chunks.
      step('copy node_modules')
      run('cp', ['-a', '--reflink=auto', path.join(REPO, 'node_modules'), path.join(src, 'node_modules')])
    } else {
      step('npm ci')
      run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: src })
    }

    const env = { ...process.env, NUXT_TELEMETRY_DISABLED: '1' }
    if (opts.skipCi) {
      step('npm run ci: skipped (--skip-ci)')
    } else {
      step('npm run ci')
      try {
        run('npm', ['run', 'ci'], { cwd: src, env })
      } catch {
        throw new Error(`npm run ci fails at ${shortSha}. Fix it, or pass --skip-ci.`)
      }
    }

    step(`nuxt build (NUXT_APP_BASE_URL=${BASE_URL}, BOOMAIL_BACKEND=real)`)
    run('npx', ['nuxt', 'build'], { cwd: src, env: { ...env, NUXT_APP_BASE_URL: BASE_URL, BOOMAIL_BACKEND: 'real' } })
    const output = path.join(src, '.output')
    if (!fs.existsSync(path.join(output, 'server/index.mjs'))) throw new Error('nuxt build wrote no .output/server/index.mjs.')

    step(`pack ${name}`)
    fs.mkdirSync(stage)
    // dereference: Nitro may link packages inside .output; the release holds real files.
    fs.cpSync(output, path.join(stage, '.output'), { recursive: true, dereference: true })
    const maps = stripSourceMaps(path.join(stage, '.output'))
    console.log(`Removed ${maps} source map file(s).`)
    fs.cpSync(path.join(src, 'deploy'), path.join(stage, 'deploy'), { recursive: true })
    const imported = stageImporter(src, stage)
    console.log(`Importer: ${imported.length} files (tools/migrate, ${DEPLOY_ENTRIES.join(', ')} and what they import).`)
    fs.writeFileSync(path.join(stage, 'VERSION'), versionText({
      sha, shortSha, date: new Date().toISOString(), node: process.version, skipCi: opts.skipCi
    }))

    step('scan for build machine paths')
    const leaks = scanForLeaks(stage, machineNeedles([tmp, src]))
    if (leaks.length) {
      for (const l of leaks.slice(0, 20)) console.error(`  ${l.file}: ${l.needle}`)
      throw new Error(`The release holds ${leaks.length} path(s) of this machine. Nothing was written.`)
    }
    console.log('No home directory, repo path, temp path or user name in the release.')

    const outDir = path.join(REPO, 'releases')
    fs.mkdirSync(outDir, { recursive: true })
    const tarball = path.join(outDir, `${name}.tar.gz`)
    run('tar', ['-czf', tarball, '--owner=0', '--group=0', '-C', tmp, name])

    console.log(`\nRelease: releases/${name}.tar.gz (${(fs.statSync(tarball).size / 1e6).toFixed(1)} MB)\n`)
    console.log(serverCommands(name))
    return tarball
  } finally {
    if (opts.keep) console.log(`\nKept ${tmp}`)
    else fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2))
    if (opts.help) {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 22).map(l => l.replace(/^\/\/ ?/, '')).join('\n'))
    } else {
      release(opts)
    }
  } catch (err) {
    console.error(`release: ${err.message}`)
    process.exitCode = 1
  }
}
