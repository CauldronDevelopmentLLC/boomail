// Prefs and Sieve output on temp dirs. Synthetic data only.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runImport, summary } from '../lib/importer.js'
import { loadGenerator } from '../lib/generator.js'
import { findOnPath, resolveOwner, sievecCompiler, stamp } from '../lib/write.js'

const PREF = [
  'full_name=Dan Example',
  'email_address=dan@example.com',
  'filter0=From,boss@example.org,INBOX.Work',
  'filter1=Subject,newsletter,Lists'
].join('\n') + '\n'

const NOW = '20261116T010203Z'
let dir, data, out, vmail, generate
const sdir = () => join(vmail, 'example.com', 'sieve')
const script = () => join(sdir(), 'dan', 'boomail.sieve')
const link = () => join(sdir(), 'dan.sieve')

beforeAll(async () => { generate = (await loadGenerator()).generate })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'boomail-write-'))
  data = join(dir, 'data')
  out = join(dir, 'users')
  vmail = join(dir, 'vmail')
  mkdirSync(data)
  mkdirSync(out)
  mkdirSync(join(vmail, 'example.com'), { recursive: true })
  writeFileSync(join(data, 'dan@example.com.pref'), PREF)
  writeFileSync(join(data, 'dan@example.com.sig'), 'Dan\n')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = (opts = {}) => runImport({ dataDir: data, out, sieveDir: vmail, users: ['dan@example.com'], generate, now: NOW, ...opts })
const files = d => existsSync(d) ? readdirSync(d).sort() : []

describe('prefs output', () => {
  it('writes prefs with the right modes', () => {
    const [r] = run().results
    expect(r.failed).toBe(null)
    const d = join(out, 'dan@example.com')
    expect(statSync(d).mode & 0o777).toBe(0o750)
    expect(statSync(join(d, 'prefs.json')).mode & 0o777).toBe(0o640)
    expect(JSON.parse(readFileSync(join(d, 'prefs.json'), 'utf8')).identities.addresses[0].name).toBe('Dan Example')
  })

  it('keeps an existing prefs.json without --force', () => {
    const d = join(out, 'dan@example.com')
    mkdirSync(d)
    writeFileSync(join(d, 'prefs.json'), '{"saved":true}\n')
    const res = run()
    expect(res.results[0].failed).toBe(null)
    expect(readFileSync(join(d, 'prefs.json'), 'utf8')).toBe('{"saved":true}\n')
    expect(files(d)).toEqual(['prefs.json'])
    expect(summary(res)).toContain('prefs.json exists (saved in boomail?); kept it. Use --force to replace it.')
    // The Sieve part still runs.
    expect(existsSync(script())).toBe(true)
  })

  it('backs up an existing prefs.json with --force', () => {
    const d = join(out, 'dan@example.com')
    mkdirSync(d)
    writeFileSync(join(d, 'prefs.json'), '{"saved":true}\n')
    run({ force: true })
    expect(readFileSync(join(d, `prefs.json.bak-${NOW}`), 'utf8')).toBe('{"saved":true}\n')
    expect(JSON.parse(readFileSync(join(d, 'prefs.json'), 'utf8')).version).toBe(1)
  })
})

describe('sieve output', () => {
  it('writes the script and the active link', () => {
    const [r] = run().results
    expect(r.failed).toBe(null)
    expect(statSync(script()).mode & 0o777).toBe(0o600)
    expect(statSync(join(sdir(), 'dan')).mode & 0o777).toBe(0o700)
    expect(lstatSync(link()).isSymbolicLink()).toBe(true)
    expect(readlinkSync(link())).toBe('dan/boomail.sieve')
    const text = readFileSync(link(), 'utf8')
    expect(text).toBe(generate(r.rules))
    expect(text.match(/\{ fileinto /g).length).toBe(2)
  })

  it('a second run changes nothing', () => {
    run()
    const res = run()
    expect(res.results[0].plan.steps).toEqual([])
    expect(summary(res)).toContain('is already up to date')
  })

  it('keeps a different active script without --force', () => {
    mkdirSync(sdir())
    writeFileSync(link(), 'keep me\n')
    const res = run()
    expect(res.results[0].failed).toBe(null)
    expect(readFileSync(link(), 'utf8')).toBe('keep me\n')
    expect(existsSync(script())).toBe(false)
    const text = summary(res)
    expect(text).toContain('is a different active script; kept it.')
    expect(text).toContain('sieve: nothing written for this user')
  })

  it('backs up a different active script and a changed boomail.sieve with --force', () => {
    mkdirSync(join(sdir(), 'dan'), { recursive: true })
    writeFileSync(link(), 'old active\n')
    writeFileSync(script(), 'old boomail\n')
    run({ force: true })
    expect(readFileSync(`${link()}.bak-${NOW}`, 'utf8')).toBe('old active\n')
    expect(readFileSync(`${script()}.bak-${NOW}`, 'utf8')).toBe('old boomail\n')
    expect(readlinkSync(link())).toBe('dan/boomail.sieve')
  })

  it('keeps a changed boomail.sieve without --force', () => {
    mkdirSync(join(sdir(), 'dan'), { recursive: true })
    writeFileSync(script(), 'saved in boomail\n')
    const res = run()
    expect(readFileSync(script(), 'utf8')).toBe('saved in boomail\n')
    expect(existsSync(link())).toBe(false)
    expect(summary(res)).toContain('exists and differs (saved in boomail?); kept it.')
  })

  it('dry run plans every path and writes nothing', () => {
    const res = run({ dryRun: true })
    expect(files(out)).toEqual([])
    expect(files(join(vmail, 'example.com'))).toEqual([])
    const text = summary(res, { dryRun: true })
    for (const p of [join(out, 'dan@example.com', 'prefs.json'), script()]) expect(text).toContain(`would write ${p}`)
    expect(text).toContain(`would link ${link()} -> dan/boomail.sieve`)
    expect(text).toContain('rules: 2 (0 skipped)')
  })

  it('fails the user loudly when sievec rejects the script, and writes nothing for that user', () => {
    const compile = vi.fn(() => ({ ok: false, output: 'boomail: line 3: error: bad\nmore' }))
    const res = run({ compile })
    const [r] = res.results
    expect(r.failed).toBe('sievec failed: boomail: line 3: error: bad | more')
    expect(files(out)).toEqual([])
    expect(existsSync(sdir())).toBe(false)
    expect(summary(res)).toContain('dan@example.com: FAILED: sievec failed')
  })

  it('fails the user when the mail domain has no directory', () => {
    rmSync(join(vmail, 'example.com'), { recursive: true })
    const [r] = run().results
    expect(r.failed).toMatch(/no mail directory/)
  })

  it('chowns as root only', () => {
    const chown = vi.fn(), lchown = vi.fn()
    const owner = { uid: 10, gid: 20, spec: 'boomail' }, sieveOwner = { uid: 1000, gid: 1000, spec: '1000:1000' }
    run({ owner, sieveOwner, apply: { isRoot: true, chown, lchown } })
    expect(chown).toHaveBeenCalledWith(join(out, 'dan@example.com'), 10, 20)
    expect(chown.mock.calls.filter(c => c[1] === 10).length).toBe(4) // dir + 3 files
    expect(chown.mock.calls.filter(c => c[1] === 1000).length).toBe(3) // sieve dir, user dir, script
    expect(lchown).toHaveBeenCalledWith(link(), 1000, 1000)
    rmSync(join(out, 'dan@example.com'), { recursive: true })
    const chown2 = vi.fn()
    run({ owner, sieveOwner, force: true, apply: { isRoot: false, chown: chown2, lchown: chown2 } })
    expect(chown2).not.toHaveBeenCalled()
  })
})

describe('helpers', () => {
  it('resolves owners from passwd and group files', () => {
    writeFileSync(join(dir, 'passwd'), 'root:x:0:0::/root:/bin/sh\nboomail:x:990:985::/var/lib/boomail:/usr/sbin/nologin\n')
    writeFileSync(join(dir, 'group'), 'root:x:0:\nboomail:x:986:\nmail:x:8:\n')
    const files = { passwd: join(dir, 'passwd'), group: join(dir, 'group') }
    expect(resolveOwner('boomail', files)).toMatchObject({ uid: 990, gid: 986 })
    expect(resolveOwner('boomail:mail', files)).toMatchObject({ uid: 990, gid: 8 })
    expect(resolveOwner('1000:1000', files)).toMatchObject({ uid: 1000, gid: 1000 })
    expect(resolveOwner('1000', files)).toMatchObject({ uid: 1000, gid: 1000 })
    expect(() => resolveOwner('nobody-here', files)).toThrow(/No user/)
    expect(() => resolveOwner('boomail:nogroup', files)).toThrow(/No group/)
  })

  it('runs sievec in a temp dir', () => {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const fake = join(bin, 'sievec')
    writeFileSync(fake, '#!/bin/sh\nif grep -q BAD "$1"; then echo "error: bad command" >&2; exit 89; fi\n: > "$2"\n')
    chmodSync(fake, 0o755)
    expect(findOnPath('sievec', `/nonexistent:${bin}`)).toBe(fake)
    expect(findOnPath('sievec', '/nonexistent')).toBe(null)
    const compile = sievecCompiler(fake)
    expect(compile('require "fileinto";\n')).toEqual({ ok: true, output: '' })
    expect(compile('BAD\n')).toEqual({ ok: false, output: 'error: bad command' })
  })

  it('stamps are file-name safe', () => {
    expect(stamp(new Date('2026-11-16T01:02:03.456Z'))).toBe('20261116T010203Z')
  })
})
