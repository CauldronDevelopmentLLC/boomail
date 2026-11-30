import { describe, it, expect, beforeEach } from 'vitest'
import { createFakeWorld, createSieveStore, checkSieve } from '../index.js'

describe('checkSieve', () => {
  const ok = [
    'keep;',
    '',
    '# only a comment\n',
    'require ["fileinto", "mailbox"];\nif header :contains "subject" "x" { fileinto :create "INBOX.x"; stop; }',
    'require "fileinto";\nif anyof (header :is "x-spam-flag" "YES", size :over 1M) { fileinto "Spam"; } elsif exists "list-id" { keep; } else { discard; }',
    'require ["vacation"];\nvacation :days 7 :subject "Away" text:\nI am away.\n..dot line\n.\n;',
    'require ["imap4flags", "regex"];\nif header :regex "subject" "^\\\\[urgent\\\\]" { addflag "\\\\Flagged"; }',
    '/* block\ncomment */ if not address :domain :is "from" "example.com" { redirect "a@example.org"; }',
    'require "copy";\nredirect :copy "a@example.org";'
  ]
  for (const script of ok) {
    it(`accepts ${JSON.stringify(script.slice(0, 50))}`, () => {
      expect(checkSieve(script)).toEqual({ ok: true, errors: [] })
    })
  }

  const bad = [
    ['require ["fileinto"];\nif header :contains "subject" {\n', 2, /never closed/],
    ['keep;\n}\n', 2, /no matching/],
    ['if header :is "subject" "x" { fileinto "A"; }', 1, /require "fileinto"/],
    ['require "fileinto";\nif true { fileinto :create "A"; }', 2, /require "mailbox"/],
    ['keep\nstop;', 2, /Unknown test "stop"/],
    ['frobnicate;', 1, /Unknown command/],
    ['require "nosuch";', 1, /Unknown extension/],
    ['keep;\nrequire "fileinto";', 2, /before every other/],
    ['else { keep; }', 1, /must follow if/],
    ['if true keep;', 1, /Expected ";"|needs a block/],
    ['fileinto "x"', 1, /Expected ";"/],
    ['require "fileinto";\nfileinto "unterminated;\n', 2, /not closed/],
    ['if header :is "subject" { keep; }', 1, /header list and a key list/],
    ['require ["vacation"];\nvacation text:\nno dot\n', 2, /closing dot/],
    ['if allof () { keep; }', 1, /Expected a test/]
  ]
  for (const [script, line, message] of bad) {
    it(`rejects ${JSON.stringify(script.slice(0, 50))}`, () => {
      const r = checkSieve(script)
      expect(r.ok).toBe(false)
      expect(r.errors[0].line).toBe(line)
      expect(r.errors.map(e => e.message).join(' ')).toMatch(message)
    })
  }

  it('reports every semantic error', () => {
    const r = checkSieve('fileinto "a";\nvacation "b";\n')
    expect(r.errors.map(e => e.line)).toEqual([1, 2])
  })
})

describe('fake SieveStore', () => {
  let world, sv
  beforeEach(async () => {
    world = createFakeWorld()
    sv = await createSieveStore({ user: 'jo@example.com', password: 'boo', config: { world } })
  })

  it('loads fixture scripts and the active one', async () => {
    expect(await sv.listScripts()).toEqual([{ name: 'boomail', active: true }, { name: 'old-vacation', active: false }])
    expect(await sv.getScript('boomail')).toContain('fileinto :create "Lists.FSB"')
    for (const { name } of await sv.listScripts()) expect((await sv.checkScript(await sv.getScript(name))).ok).toBe(true)
  })

  it('keeps scripts per user', async () => {
    const other = await createSieveStore({ user: 'test@example.com', password: 'test', config: { world } })
    expect(await other.listScripts()).toEqual([])
    await other.putScript('mine', 'keep;')
    expect((await sv.listScripts()).map(x => x.name)).not.toContain('mine')
  })

  it('switches and clears the active script', async () => {
    await sv.setActive('old-vacation')
    expect((await sv.listScripts()).filter(x => x.active).map(x => x.name)).toEqual(['old-vacation'])
    await sv.deleteScript('boomail')
    await sv.setActive('')
    expect((await sv.listScripts()).some(x => x.active)).toBe(false)
    await expect(sv.setActive('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(sv.deleteScript('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('refuses bad scripts with the line, and big ones', async () => {
    const e = await sv.putScript('x', 'keep;\n\nfileinto "a";').catch(x => x)
    expect(e).toMatchObject({ code: 'SIEVE_ERROR', detail: { line: 3 } })
    expect(e.message).toMatch(/^Line 3: /)
    await expect(sv.putScript('', 'keep;')).rejects.toMatchObject({ code: 'SIEVE_ERROR' })
    const small = createFakeWorld({ config: { ...world.config, maxScriptSize: 10 } })
    const sv2 = await createSieveStore({ user: 'jo@example.com', password: 'boo', config: { world: small } })
    await expect(sv2.putScript('big', '# ' + 'x'.repeat(20))).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('needs the right password and fails after close', async () => {
    await expect(createSieveStore({ user: 'jo@example.com', password: 'x', config: { world } })).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    await sv.close()
    await expect(sv.listScripts()).rejects.toMatchObject({ code: 'MAIL_SERVER' })
  })
})
