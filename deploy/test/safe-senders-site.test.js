// deploy/safe-senders-site.js: the site-wide list file as a Sieve script.
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEPLOY } from './helpers.js'
import { parseList, siteScript } from '../safe-senders-site.js'

const SCRIPT = path.join(DEPLOY, 'safe-senders-site.js')

describe('safe-senders-site.js', () => {
  it('reads addresses and domains, comments and blank lines, each entry once', () => {
    const { entries, errors } = parseList('# site list\n\nAnn <ANN@Example.com>  # the accountant\nexample.org\n@Example.org\nbo#x@example.net\n')
    expect(errors).toEqual([])
    expect(entries).toEqual(['ann@example.com', '@example.org', 'bo#x@example.net'])
  })

  it('names each bad line with its number', () => {
    expect(parseList('ok@example.com\nnot an address\n\n@\n').errors).toEqual([{ line: 2, text: 'not an address' }, { line: 4, text: '@' }])
  })

  it('writes the same tests as a user list, under a header', () => {
    const s = siteScript(['ann@example.com', '@example.org'])
    expect(s).toMatch(/^# boomail: the site-wide safe senders/)
    expect(s).toContain('require ["variables", "include"];\nglobal "boomail_safe";\n')
    expect(s).toContain('if address :all :is "from" ["ann@example.com"] { set "boomail_safe" "1"; }\n')
    expect(s).toContain('if address :domain :is "from" ["example.org"] { set "boomail_safe" "1"; }\n')
    // The example list gives a script that only declares the variable.
    expect(parseList(fs.readFileSync(path.join(DEPLOY, 'safe-senders.txt.example'), 'utf8'))).toEqual({ entries: [], errors: [] })
  })

  it('prints the script, or the bad lines and exit 1 with no script', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-safe-site-'))
    try {
      const f = path.join(dir, 'list.txt')
      fs.writeFileSync(f, 'ann@example.com\n')
      let r = spawnSync(process.execPath, [SCRIPT, f], { encoding: 'utf8' })
      expect(r.status).toBe(0)
      expect(r.stdout).toBe(siteScript(['ann@example.com']))
      fs.appendFileSync(f, 'what\n')
      r = spawnSync(process.execPath, [SCRIPT, f], { encoding: 'utf8' })
      expect(r.status).toBe(1)
      expect(r.stdout).toBe('')
      expect(r.stderr).toBe(`${f}:2: not an address or a domain: what\n`)
      r = spawnSync(process.execPath, [SCRIPT, path.join(dir, 'missing.txt')], { encoding: 'utf8' })
      expect(r.status).toBe(1)
      expect(r.stderr).toContain('cannot read')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs when started through a symlinked directory (/opt/boomail/current)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-safe-site-'))
    try {
      const f = path.join(dir, 'list.txt')
      fs.writeFileSync(f, 'ann@example.com\n')
      fs.symlinkSync(path.dirname(DEPLOY.replace(/\/$/, '')), path.join(dir, 'current'))
      const r = spawnSync(process.execPath, [path.join(dir, 'current/deploy/safe-senders-site.js'), f], { encoding: 'utf8' })
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout).toBe(siteScript(['ann@example.com']))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
