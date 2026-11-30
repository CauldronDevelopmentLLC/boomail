// Synthetic fixtures only. Never copy real SquirrelMail files into the repo.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as s from '../../../shared/schema.js'
import { prefs as prefsSchema } from '../../../shared/prefs/index.js'
import { rules as rulesSchema } from '../../../shared/api/filters.js'
import { checkUsers, runImport, summary } from '../lib/importer.js'
import { mapPrefs } from '../lib/map.js'
import { convertFilters } from '../lib/filters.js'
import { parsePrefs, countNonDefault } from '../lib/files.js'
import { main, parseArgs, parseUsersFile } from '../cli.js'

const DEFAULT_PREF = 'full_name=\nreply_to=\nshow_html_default=0\ninclude_self_reply_all=0\ndo_not_reply_to_self=1\n'
const BARE = 'do_not_reply_to_self=1\nhililist=a:0:{}\ninclude_self_reply_all=0\njavascript_on=1\nshow_html_default=0\n'

const ALICE = [
  'full_name=Alice Example',
  'email_address=alice@example.com',
  'reply_to=Alice <replies@example.com>',
  'identities=3',
  'full_name1=Alice Work',
  'email_address1=*@work.example.org',
  'reply_to1=',
  'full_name2=Alice Example',
  'email_address2=alice@old.example.net',
  'reply_to2=not an address',
  'chosen_theme=../themes/dompie_theme.php',
  'timezone=America/New_York',
  'language=en_US',
  'hour_format=1',
  'date_format=3',
  'show_full_date=1',
  'show_num=200',
  'show_html_default=1',
  'attachment_common_show_images=1',
  'order1=1', 'order2=5', 'order3=2', 'order4=3', 'order5=4', 'order6=6',
  'sort=6',
  'thread_INBOX=1', 'thread_Lists=0', 'thread_INBOX.Sent=1',
  'collapse_folder_Projects=1', 'collapse_folder_INBOX=0',
  'unseen_notify=3', 'unseen_type=2',
  'reply_citation_style=author_said',
  'include_self_reply_all=1',
  'delete_move_next_t=on', 'delete_move_next_b=0', 'delete_move_next_formATtop=on',
  'prefix_sig=1',
  'use_signature=0',
  'mailfetch_pass_0=SECRETPASS',
  'mailfetch_server_0=pop.example.com',
  'security_tokens=a:1:{s:3:"abc";i:1;}',
  'hililist=a:2:{i:0;a:1:{s:4:"name";s:1:"x";}i:1;a:1:{s:4:"name";s:1:"y";}}',
  'newmail_media=bell.wav',
  'bayesspam_folder=Spam',
  'filters_spam_folder=Spam',
  'filter0=From,boss@example.com,INBOX.Work',
  'filter1=To or Cc,list@lists.example.com,Lists',
  'filter2=Subject,a###COMMA###b,INBOX.Misc',
  'filter3=Header,X-Spam-Flag: YES,Spam',
  'filter4=Bogus,x,INBOX',
  'filter6=Cc,cc@example.com,INBOX.Cc'
].join('\n') + '\n'

let dir, data, out

function write(name, text) { writeFileSync(join(data, name), text) }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'boomail-migrate-'))
  data = join(dir, 'data')
  out = join(dir, 'users')
  mkdirSync(data)
  write('default_pref', DEFAULT_PREF)
  // alice: lowercase file is richest; a newer mixed-case file holds defaults only.
  write('alice@example.com.pref', ALICE)
  write('Alice@example.com.pref', BARE)
  write('ALICE@example.com.pref', BARE + 'sort=0\n')
  write('alice@example.com.sig', 'Alice\nexample\n\n')
  write('alice@example.com.si1', 'Work sig\n')
  write('alice@example.com.si2', '')
  write('alice@example.com.si7', 'orphan\n')
  write('Alice@example.com.sig', 'other spelling\n')
  write('alice@example.com.abook', 'x|y|z\n')
  write('alice@example.com.spam', 'x\n')
  write('alice@example.com-spamrc', 'x\n')
  write('alice@example.com.words', 'x\n')
  mkdirSync(join(data, 'alice@example.com.gnupg'))
  mkdirSync(join(data, 'alice@example.com@example.com.gnupg'))
  // bob: only a mixed-case file that is richer than the lowercase one.
  write('bob@example.com.pref', BARE)
  write('Bob@example.com.pref', BARE + 'chosen_theme=../themes/christmas.php\nshow_num=5\n')
  // carol is not in the users list and must not be imported.
  write('carol@example.com.pref', ALICE)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const USERS = ['alice@example.com', 'Bob@Example.com', 'nobody@example.com']

describe('parsePrefs', () => {
  it('splits at the first =', () => {
    const p = parsePrefs('a=1\nb=x=y\r\n=bad\nnoeq\nc=\n')
    expect([...p]).toEqual([['a', '1'], ['b', 'x=y'], ['c', '']])
  })
  it('counts non-default settings', () => {
    expect(countNonDefault(parsePrefs(BARE), parsePrefs(DEFAULT_PREF))).toBe(2)
  })
})

describe('runImport', () => {
  it('has no default users list', () => {
    expect(() => runImport({ dataDir: data, dryRun: true })).toThrow(/--users or --users-file/)
    expect(() => runImport({ dataDir: data, dryRun: true, users: [] })).toThrow(/no default list/)
    expect(() => checkUsers(['not an address'])).toThrow(/Not an email address/)
    expect(checkUsers(['Alice@Example.com', 'alice@example.com', 'bob@example.org'])).toEqual(['alice@example.com', 'bob@example.org'])
  })

  it('dry run writes nothing', () => {
    const res = runImport({ dataDir: data, out, dryRun: true, users: USERS })
    expect(existsSync(out)).toBe(false)
    expect(res.results.every(r => !r.applied)).toBe(true)
    const text = summary(res, { dryRun: true })
    expect(text).toMatch(/^Dry run/)
    expect(text).toContain('total: 2/3 users ok, 1 failed')
    expect(text).toContain(`would write ${join(out, 'alice@example.com', 'prefs.json')} (0640`)
    expect(text).not.toMatch(/Alice Example|SECRETPASS|INBOX/)
  })

  it('keeps the profile with the most non-default settings, never by date', () => {
    const { results } = runImport({ dataDir: data, dryRun: true, users: USERS })
    const [alice, bob, nobody] = results
    expect(alice.chosen).toBe('alice@example.com.pref')
    expect(bob.address).toBe('bob@example.com')
    expect(bob.chosen).toBe('Bob@example.com.pref')
    expect(bob.log).toContain('skipped file bob@example.com.pref: other spelling with 2 non-default settings; not merged')
    expect(nobody.found).toBe(false)
    const skipped = alice.log.filter(l => l.startsWith('skipped file')).map(l => l.split(':')[0].slice(13))
    expect(skipped.sort()).toEqual([
      'ALICE@example.com.pref', 'Alice@example.com.pref', 'Alice@example.com.sig',
      'alice@example.com-spamrc', 'alice@example.com.abook', 'alice@example.com.gnupg',
      'alice@example.com.spam', 'alice@example.com.words', 'alice@example.com@example.com.gnupg'
    ].sort())
    expect(alice.counts.skippedFiles).toBe(9)
  })

  it('writes prefs.json, filters.json and import.log', () => {
    mkdirSync(out)
    const res = runImport({ dataDir: data, out, users: USERS })
    expect(res.results.map(r => r.applied)).toEqual([true, true, false])
    const d = join(out, 'alice@example.com')
    const prefs = JSON.parse(readFileSync(join(d, 'prefs.json'), 'utf8'))
    expect(s.check(prefsSchema, prefs).ok).toBe(true)
    const filters = JSON.parse(readFileSync(join(d, 'filters.json'), 'utf8'))
    expect(s.check(rulesSchema, filters.rules).ok).toBe(true)
    for (const f of ['prefs.json', 'filters.json', 'import.log']) expect(statSync(join(d, f)).mode & 0o777).toBe(0o640)
    expect(statSync(d).mode & 0o777).toBe(0o750)
    const log = readFileSync(join(d, 'import.log'), 'utf8')
    expect(log).toContain('not imported: mailfetch_pass_0')
    expect(log).toContain('not imported: hililist (2 entries)')
    expect(log).not.toContain('SECRETPASS')
    expect(JSON.stringify(prefs)).not.toContain('SECRETPASS')
    expect(existsSync(join(out, 'carol@example.com'))).toBe(false)
    expect(existsSync(join(out, 'nobody@example.com'))).toBe(false)
  })
})

describe('mapPrefs', () => {
  const signatures = new Map([[0, 'Alice\nexample\n\n'], [1, 'Work sig\n'], [2, ''], [7, 'orphan\n']])
  const { doc, warnings, dropped } = mapPrefs(parsePrefs(ALICE), { login: 'alice@example.com', signatures })

  it('maps each identity to an address with its own name and signature; prefix_sig adds "-- "', () => {
    expect(doc.identities).toEqual({
      addresses: [
        { email: 'alice@example.com', name: 'Alice Example', signature: '-- \nAlice\nexample', replyTo: 'replies@example.com', default: true },
        { email: '*@work.example.org', name: 'Alice Work', signature: '-- \nWork sig', replyTo: '', default: false },
        { email: 'alice@old.example.net', name: 'Alice Example', signature: '', replyTo: '', default: false }
      ]
    })
    expect(warnings.some(w => /one name per user|one signature per user/.test(w))).toBe(false)
    expect(warnings.filter(w => w.startsWith('identity 2:'))).toEqual(['identity 2: reply_to is not one address; dropped it.'])
    expect(warnings).toContain('identity 2: reply_to is not one address; dropped it.')
    expect(warnings).toContain('signature 7: no identity 7; not imported.')
    expect(warnings).toContain('use_signature was off. Signature text kept; signatures are off.')
    expect(doc.signature).toEqual({ enabled: false, sigFirst: false })
  })

  it('maps display, list, folders and compose', () => {
    expect(doc.display).toEqual({
      timezone: 'America/New_York', language: 'en', dateFormat: 'locale', hour24: true,
      pageSize: 200, theme: 'dompie'
    })
    expect(doc.list).toEqual({
      columns: ['flags', 'from', 'date', 'subject', 'size'],
      sort: { field: 'arrival', dir: 'desc' },
      threadFolders: ['INBOX', 'INBOX.Sent']
    })
    expect(doc.folders).toEqual({ collapsed: ['Projects'], unseenNotify: 'all', unseenType: 'both' })
    expect(doc.compose).toEqual({ citationStyle: 'author_said', includeSelfReplyAll: true, requestMdn: false })
  })

  it('lists dropped keys by name', () => {
    const keys = dropped.map(d => d.key)
    for (const k of ['mailfetch_pass_0', 'security_tokens', 'hililist', 'newmail_media', 'bayesspam_folder', 'filters_spam_folder', 'date_format']) {
      expect(keys).toContain(k)
    }
    // Always on in boomail, so not imported.
    for (const k of ['show_full_date', 'show_html_default', 'attachment_common_show_images']) {
      expect(dropped).toContainEqual({ key: k, reason: 'always on in boomail' })
    }
    expect(keys.some(k => k.startsWith('filter') && /\d$/.test(k))).toBe(false)
    expect(keys).not.toContain('full_name')
    expect(keys).not.toContain('use_signature')
  })

  it('keeps the same signature on each address and skips repeated addresses', () => {
    const r = mapPrefs(parsePrefs('full_name=Eve\nemail_address=eve@example.com\nidentities=3\nfull_name1=Eve\nemail_address1=eve@example.org\nfull_name2=\nemail_address2=EVE@example.com\n'),
      { login: 'eve@example.com', signatures: new Map([[0, 'Eve\n'], [1, 'Eve'], [2, '']]) })
    expect(r.doc.identities).toEqual({
      addresses: [
        { email: 'eve@example.com', name: 'Eve', signature: 'Eve', replyTo: '', default: true },
        { email: 'eve@example.org', name: 'Eve', signature: 'Eve', replyTo: '', default: false }
      ]
    })
    expect(r.warnings).toEqual(['identity 2: same address as an earlier identity; skipped.'])
    expect(r.counts).toEqual({ addresses: 2, signatures: 2 })
  })

  it('gives each identity its own signature; an empty one stays empty', () => {
    const r = mapPrefs(parsePrefs('full_name=Dan\nidentities=4\nemail_address1=dan@example.org\nfull_name2=Dan Two\nemail_address2=dan@jo.example.com\nemail_address3=dan@labs.example\n'),
      { login: 'dan@example.com', signatures: new Map([[0, '\n'], [1, ''], [2, 'Dan two\n'], [3, 'Dan three']]) })
    expect(r.doc.identities.addresses.map(a => [a.email, a.name, a.signature])).toEqual([
      ['dan@example.com', 'Dan', ''],
      ['dan@example.org', '', ''],
      ['dan@jo.example.com', 'Dan Two', 'Dan two'],
      ['dan@labs.example', '', 'Dan three']
    ])
    expect(r.warnings).toEqual([])
    expect(r.counts.signatures).toBe(2)
  })

  it('prefix_sig adds "-- " to each signature that has text and no such line', () => {
    const r = mapPrefs(parsePrefs('prefix_sig=1\nidentities=3\nemail_address=a@example.com\nemail_address1=b@example.com\nemail_address2=c@example.com\n'),
      { login: 'a@example.com', signatures: new Map([[0, 'A'], [1, '-- \nB'], [2, '  ']]) })
    expect(r.doc.identities.addresses.map(a => a.signature)).toEqual(['-- \nA', '-- \nB', ''])
    const long = mapPrefs(parsePrefs('prefix_sig=1\n'), { login: 'a@example.com', signatures: new Map([[0, 'x'.repeat(20000)]]) })
    expect(long.doc.identities.addresses[0].signature).toHaveLength(20000)
    expect(long.warnings).toContain('identity 0: prefix_sig: the signature is too long to add the "-- " line; not added.')
  })

  it('warns when an identity with a name or signature has no address', () => {
    const r = mapPrefs(parsePrefs('identities=2\nfull_name1=Lost\n'), { login: 'a@example.com', signatures: new Map([[1, 'Lost sig']]) })
    expect(r.doc.identities.addresses.map(a => a.email)).toEqual(['a@example.com'])
    expect(r.warnings).toEqual(['identity 1: no email address; skipped with its name and signature.'])
  })

  it('maps use_signature to signature.enabled', () => {
    const en = text => mapPrefs(parsePrefs(text), { login: 'a@example.com' }).doc.signature.enabled
    expect(en('full_name=A\n')).toBe(true)
    expect(en('use_signature=1\n')).toBe(true)
    expect(en('use_signature=on\n')).toBe(true)
    expect(en('use_signature=0\n')).toBe(false)
    expect(en('use_signature=off\n')).toBe(false)
  })

  it('maps themes', () => {
    const t = f => mapPrefs(parsePrefs(`chosen_theme=${f}`), { login: 'a@example.com' })
    expect(t('../themes/boo2.php').doc.display.theme).toBe('boo2')
    expect(t('../themes/slashdot_theme.php').doc.display.theme).toBe('slashdot')
    expect(t('../themes/black_bean_burrito_theme.php').doc.display.theme).toBe('black-bean-burrito')
    const other = t('../themes/christmas.php')
    expect(other.doc.display.theme).toBe('system')
    expect(other.warnings[0]).toMatch(/christmas\.php.*System/)
  })

  it('uses the login for an empty default identity and clamps show_num', () => {
    const r = mapPrefs(parsePrefs('full_name=\nshow_num=5\nlanguage=ka\nhour_format=2\ntimezone=Not/AZone\n'), { login: 'b@example.com' })
    expect(r.doc.identities).toEqual({ addresses: [{ email: 'b@example.com', name: '', signature: '', replyTo: '', default: true }] })
    expect(r.doc.display.pageSize).toBe(10)
    expect(r.doc.display.language).toBe('ka')
    expect(r.doc.display.hour24).toBe(false)
    expect(r.doc.display.timezone).toBe('America/Los_Angeles')
    expect(r.warnings.length).toBe(2)
  })

  it('maps SquirrelMail languages and warns only for ones boomail lacks', () => {
    const lang = v => mapPrefs(parsePrefs(`language=${v}\n`), { login: 'b@example.com' })
    for (const [v, want] of [['de_DE', 'de'], ['DE_de.UTF-8', 'de'], ['it_IT', 'it'], ['ka_GE', 'ka'], ['ka', 'ka'], ['fi_FI', 'fi'], ['zh_CN', 'zh'], ['zh_CN.UTF-8', 'zh'], ['en_US', 'en'], ['en_GB.ISO-8859-1', 'en'], ['', 'en']]) {
      const r = lang(v)
      expect(r.doc.display.language, v).toBe(want)
      expect(r.warnings.filter(w => /language/.test(w)), v).toEqual([])
    }
    for (const v of ['fr_FR', 'pt_BR', 'nl_NL.UTF-8', 'zh_TW', 'zh_HK.Big5']) {
      const r = lang(v)
      expect(r.doc.display.language).toBe('en')
      expect(r.warnings.some(w => w.includes(`language "${v}"`))).toBe(true)
    }
  })
})

describe('convertFilters', () => {
  it('keeps order and converts every field', () => {
    const { rules, warnings, skipped } = convertFilters(parsePrefs(ALICE), { folders: new Set(['INBOX.Work', 'Lists', 'Spam', 'INBOX.Misc']) })
    expect(rules).toEqual([
      { field: 'from', value: 'boss@example.com', folder: 'INBOX.Work' },
      { field: 'tocc', value: 'list@lists.example.com', folder: 'Lists' },
      { field: 'subject', value: 'a,b', folder: 'INBOX.Misc' },
      { field: 'header', header: 'X-Spam-Flag', value: 'YES', folder: 'Spam' },
      { field: 'cc', value: 'cc@example.com', folder: 'INBOX.Cc' }
    ])
    expect(skipped).toEqual(['filter4: unknown field "Bogus".'])
    expect(warnings).toContain('filter6: numbering gap before it. SquirrelMail ignored rules from here on; boomail keeps them.')
    expect(warnings).toContain('filter6: folder "INBOX.Cc" does not exist.')
  })

  it('skips empty values and bad lines', () => {
    const r = convertFilters(parsePrefs('filter0=From,,INBOX\nfilter1=From\nfilter2=Header,nocolon,INBOX\n'))
    expect(r.rules).toEqual([])
    expect(r.skipped.length).toBe(3)
  })
})

describe('cli', () => {
  it('parses options with defaults', () => {
    expect(parseArgs(['--data-dir', 'd', '--users', 'a@example.com', '--dry-run'])).toMatchObject({
      dataDir: 'd', dryRun: true, usersList: 'a@example.com',
      out: '/var/lib/boomail/users', owner: 'boomail', sieveDir: '/var/spool/vmail', sieveOwner: '1000:1000', sieve: true
    })
    expect(parseArgs(['--data-dir', 'd', '--users', 'a@example.com', '--no-sieve', '--sieve-owner', '5:6', '--sievec', '/x/sievec']))
      .toMatchObject({ sieve: false, sieveOwner: '5:6', sievec: '/x/sievec' })
    expect(() => parseArgs(['--data-dir', 'd', '--dry-run'])).toThrow(/--users or --users-file/)
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown/)
  })

  it('reads a users file with comments', () => {
    expect(parseUsersFile('# users\nalice@example.com  # first\n\n  Bob@Example.com\r\n#x@example.org\n')).toEqual(['alice@example.com', 'Bob@Example.com'])
  })

  it('reports on exactly the given users and fails on a missing one', async () => {
    const file = join(dir, 'users.txt')
    writeFileSync(file, '# test users\nbob@example.com\n')
    let text = ''
    const code = await main(['--data-dir', data, '--dry-run', '--no-sieve', '--out', out, '--users', 'alice@example.com,nobody@example.org', '--users-file', file],
      { stdout: { write: t => { text += t } } })
    expect(code).toBe(1) // nobody@example.org has no profile
    expect(text).toContain('total: 2/3 users ok, 1 failed')
    expect(text.match(/^\S+@\S+:/gm)).toEqual(['alice@example.com:', 'nobody@example.org:', 'bob@example.com:'])
    expect(text).toContain('nobody@example.org: FAILED: no SquirrelMail profile')
    expect(text).not.toContain('carol@')
    expect(existsSync(out)).toBe(false)
  })

  it('does the whole import in one run', async () => {
    const vmail = join(dir, 'vmail')
    mkdirSync(join(vmail, 'example.com'), { recursive: true })
    mkdirSync(out)
    let text = ''
    const code = await main(['--data-dir', data, '--out', out, '--sieve-dir', vmail, '--users', 'alice@example.com,bob@example.com'],
      { stdout: { write: t => { text += t } }, env: { PATH: '' } })
    expect(code).toBe(0)
    expect(text).toContain('total: 2/2 users ok, 0 failed')
    expect(text).toContain('sieve: sievec not found; script not compiled')
    expect(readlinkSync(join(vmail, 'example.com', 'sieve', 'alice.sieve'))).toBe('alice/boomail.sieve')
    expect(readFileSync(join(vmail, 'example.com', 'sieve', 'alice', 'boomail.sieve'), 'utf8')).toMatch(/^# boomail-rules: /)
    expect(existsSync(join(out, 'bob@example.com', 'prefs.json'))).toBe(true)
  })
})
