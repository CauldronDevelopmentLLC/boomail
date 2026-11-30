#!/usr/bin/env node
// SquirrelMail importer. One run, as root on the server, imports the given
// users: prefs and the Sieve filter script. See lib/importer.js and lib/write.js.
//
//   node tools/migrate/cli.js --data-dir /var/lib/squirrelmail/data --users-file users.txt --dry-run
//   node tools/migrate/cli.js --data-dir /var/lib/squirrelmail/data --users-file users.txt
//
// Options:
//   --data-dir <dir>      SquirrelMail data dir (read only). Required.
//   --users <list>        addresses to import, comma separated
//   --users-file <file>   addresses to import, one per line; # starts a comment
//                         (give --users, --users-file or both; there is no default)
//   --out <dir>           boomail users dir (default /var/lib/boomail/users):
//                         <out>/<address>/prefs.json, filters.json, import.log; 0640, dir 0750
//   --owner <u[:g]>       owner of the prefs files (default boomail; chown only as root)
//   --sieve-dir <dir>     vmail root (default /var/spool/vmail):
//                         <dir>/<domain>/sieve/<user>/boomail.sieve (0600) and the
//                         active link <dir>/<domain>/sieve/<user>.sieve
//   --sieve-owner <u:g>   owner of the Sieve files (default 1000:1000; chown only as root)
//   --no-sieve            do not write Sieve scripts
//   --sievec <path>       sievec to check each script (default: sievec on PATH, if any)
//   --force               back up and replace existing prefs.json, boomail.sieve
//                         and a different active script; without it they are kept
//   --dry-run             plan and print every step, write nothing
//   --folders <file>      JSON { "<address>": ["INBOX", ...] }: warn on filter
//                         rules that point to a folder not in the list
//   --verbose             also print each user's warnings
// Exit status: 0 all users ok, 1 a user failed, 2 bad options.

import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runImport, summary } from './lib/importer.js'
import { loadGenerator } from './lib/generator.js'
import { findOnPath, resolveOwner, sievecCompiler } from './lib/write.js'

export const DEFAULTS = Object.freeze({
  out: '/var/lib/boomail/users',
  owner: 'boomail',
  sieveDir: '/var/spool/vmail',
  sieveOwner: '1000:1000'
})

const USAGE = 'Usage: cli.js --data-dir <dir> (--users <a,b> | --users-file <file>) [--out <dir>] [--owner <user[:group]>] ' +
  '[--sieve-dir <dir>] [--sieve-owner <uid:gid>] [--no-sieve] [--sievec <path>] [--force] [--dry-run] [--folders <file>] [--verbose]'

export function parseArgs(argv) {
  const opts = { ...DEFAULTS, dryRun: false, force: false, verbose: false, sieve: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value.`)
      return v
    }
    if (a === '--data-dir') opts.dataDir = next()
    else if (a === '--out') opts.out = next()
    else if (a === '--owner') opts.owner = next()
    else if (a === '--sieve-dir') opts.sieveDir = next()
    else if (a === '--sieve-owner') opts.sieveOwner = next()
    else if (a === '--no-sieve') opts.sieve = false
    else if (a === '--sievec') opts.sievec = next()
    else if (a === '--folders') opts.foldersFile = next()
    else if (a === '--users') opts.usersList = next()
    else if (a === '--users-file') opts.usersFile = next()
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--force') opts.force = true
    else if (a === '--verbose') opts.verbose = true
    else if (a === '--help' || a === '-h') opts.help = true
    else throw new Error(`Unknown option ${a}.`)
  }
  if (opts.help) return opts
  if (!opts.dataDir) throw new Error('Give --data-dir.')
  if (!opts.usersList && !opts.usersFile) {
    throw new Error('Give the users to import with --users or --users-file. There is no default list.')
  }
  return opts
}

// One address per line. "#" starts a comment. Blank lines are ignored.
export function parseUsersFile(text) {
  return String(text).split(/\r?\n/).map(l => l.replace(/#.*/, '').trim()).filter(Boolean)
}

export function readUsers({ usersList, usersFile }) {
  const users = []
  if (usersList) users.push(...usersList.split(',').map(x => x.trim()).filter(Boolean))
  if (usersFile) users.push(...parseUsersFile(readFileSync(usersFile, 'utf8')))
  return users
}

export function readFolders(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  return new Map(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), new Set(v)]))
}

// The owner as root; elsewhere only its name (nothing is chowned).
export function ownerFor(spec, { isRoot = process.getuid?.() === 0, files } = {}) {
  return isRoot ? resolveOwner(spec, files) : { spec: String(spec) }
}

export async function main(argv, { stdout = process.stdout, env = process.env, apply, isRoot } = {}) {
  const opts = parseArgs(argv)
  if (opts.help) { stdout.write(USAGE + '\n'); return 0 }
  const folders = opts.foldersFile ? readFolders(opts.foldersFile) : undefined
  let generate, compile
  if (opts.sieve) {
    generate = (await loadGenerator()).generate
    const sievec = opts.sievec ?? findOnPath('sievec', env.PATH)
    if (sievec) compile = sievecCompiler(sievec)
  }
  const res = runImport({
    dataDir: opts.dataDir, out: opts.out, sieveDir: opts.sieve ? opts.sieveDir : undefined,
    dryRun: opts.dryRun, force: opts.force, users: readUsers(opts), folders,
    owner: ownerFor(opts.owner, { isRoot }), sieveOwner: opts.sieve ? ownerFor(opts.sieveOwner, { isRoot }) : undefined,
    generate, compile, apply
  })
  stdout.write(summary(res, opts) + '\n')
  return res.results.some(r => r.failed) ? 1 : 0
}

// Run when started as a program. Compare real paths: the release is reached
// through the /opt/boomail/current symlink, so argv[1] and import.meta.url
// name the same file by different paths.
function startedAsProgram() {
  try {
    return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (startedAsProgram()) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, e => {
    process.stderr.write(`${e.message}\n${USAGE}\n`)
    process.exitCode = 2
  })
}
