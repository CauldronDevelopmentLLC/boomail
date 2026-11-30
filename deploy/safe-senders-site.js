#!/usr/bin/env node
// The site-wide safe senders list as a Sieve script. stage.sh safe-senders
// runs it on the server with the release's Node:
//
//   node /opt/boomail/current/deploy/safe-senders-site.js /etc/boomail/safe-senders.txt
//
// It prints /etc/dovecot/sieve/global/boomail-safe-site.sieve on stdout. The
// global spam rule includes that script, like each user's own "boomail-safe"
// script, and mail from a listed sender skips the Spam folder unless rspamd
// found a DMARC failure (deploy/RUNBOOK.md, "Safe senders (optional)").
//
// The list: one address (ann@example.com) or domain (@example.org or
// example.org) per line. A domain covers that domain only, not its
// subdomains. "#" starts a comment at the start of a line or after a space.
// Blank lines are ignored. Any other line is an error: the script prints
// each bad line with its number on stderr, prints no script, and exits 1.
//
// Only node: built-ins and repo files: the release ships this file with
// shared/safe-senders.js and what it imports (deploy/release.js).

import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { normalizeEntry, safeRules } from '../shared/safe-senders.js'

const HEAD = [
  '# boomail: the site-wide safe senders. Written by stage.sh safe-senders from',
  '# /etc/boomail/safe-senders.txt; changes made here are lost. Edit that file,',
  '# then run stage.sh safe-senders again. The global spam rule includes this script.'
]

// { entries, errors: [{ line, text }] } from the list's text.
export function parseList(text) {
  const entries = []
  const errors = []
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/(^|\s)#.*$/, '').trim()
    if (!line) return
    const e = normalizeEntry(line)
    if (e) entries.push(e)
    else errors.push({ line: i + 1, text: raw.trim() })
  })
  return { entries: [...new Set(entries)], errors }
}

export function siteScript(entries) {
  return [...HEAD, ...safeRules(entries)].join('\n') + '\n'
}

function main(argv) {
  const [file] = argv
  if (!file || file === '--help' || file === '-h') {
    console.log('usage: node safe-senders-site.js <list file>   (prints the Sieve script)')
    return file ? 0 : 2
  }
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    console.error(`safe-senders-site.js: cannot read ${file}: ${e.code || e.message}`)
    return 1
  }
  const { entries, errors } = parseList(text)
  if (errors.length) {
    for (const x of errors) console.error(`${file}:${x.line}: not an address or a domain: ${x.text}`)
    return 1
  }
  process.stdout.write(siteScript(entries))
  return 0
}

// Real paths on both sides: stage.sh runs this through the /opt/boomail/current
// symlink, and import.meta.url names the resolved file.
if (import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2))
