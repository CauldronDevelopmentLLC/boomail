#!/usr/bin/env node
// The AI site file /etc/boomail/ai.json, checked the way core checks it at
// start (shared/ai-site.js, checkSite). stage.sh ai runs it on the server
// with the release's Node:
//
//   node ai-site.js check <file>
//       Checks the file. Prints "ok: <file>: AI on|off, ..." and exits 0, or
//       prints each problem on stderr and exits 1. A bad file turns AI off
//       for everyone, so stage.sh refuses to install one.
//
//   node ai-site.js render <template> <authserv-id>
//       Prints the template (deploy/ai.json.example) with its empty
//       "authservId" set, after the same check. Prints nothing and exits 1
//       when the result is bad.
//
// Only node: built-ins and repo files: the release ships this file with
// shared/ai-site.js and what it imports (deploy/release.js).

import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { checkSite } from '../shared/ai-site.js'

const AUTHSERV = /"authservId": ""/g

// { ok, value, errors: [string] } for the text of an ai.json.
export function checkText(text) {
  let doc
  try {
    doc = JSON.parse(text)
  } catch (e) {
    return { ok: false, errors: [`not JSON: ${e.message}`] }
  }
  const r = checkSite(doc)
  if (r.ok) return { ok: true, value: r.value, errors: [] }
  return { ok: false, errors: r.errors.map(x => `${x.path || '(top)'}: ${x.message}`) }
}

// The template's text with authservId set. Throws when the template does not
// have exactly one empty "authservId".
export function render(template, authservId) {
  const n = (template.match(AUTHSERV) || []).length
  if (n !== 1) throw new Error(`the template must have one "authservId": "" (it has ${n})`)
  return template.replace(AUTHSERV, `"authservId": ${JSON.stringify(String(authservId))}`)
}

export function summary(value) {
  const def = value.models.find(m => m.default)
  return [
    `AI ${value.enabled ? 'on' : 'off'}`,
    `${value.models.length} models (default ${def.id})`,
    `efforts ${value.efforts.join(' ')}`,
    `authservId ${value.authservId || '(empty: no auth result is trusted)'}`
  ].join(', ')
}

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    console.error(`ai-site.js: cannot read ${file}: ${e.code || e.message}`)
    return null
  }
}

function main(argv) {
  const [cmd, file, id] = argv
  if (!cmd || cmd === '--help' || cmd === '-h' || !['check', 'render'].includes(cmd) || !file || (cmd === 'render' && id === undefined)) {
    console.log('usage: node ai-site.js check <ai.json>                 (checks the file)')
    console.log('       node ai-site.js render <template> <authserv-id> (prints the file to install)')
    return cmd === '--help' || cmd === '-h' ? 0 : 2
  }
  let text = read(file)
  if (text === null) return 1
  if (cmd === 'render') {
    try {
      text = render(text, id)
    } catch (e) {
      console.error(`ai-site.js: ${file}: ${e.message}`)
      return 1
    }
  }
  const r = checkText(text)
  if (!r.ok) {
    for (const e of r.errors) console.error(`${file}: ${e}`)
    return 1
  }
  if (cmd === 'render') process.stdout.write(text)
  else console.log(`ok: ${file}: ${summary(r.value)}`)
  return 0
}

// Real paths on both sides: stage.sh runs this through the /opt/boomail/current
// symlink, and import.meta.url names the resolved file.
if (import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2))
