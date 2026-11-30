import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { get, put } from '#shared/api/filters.js'
import { BoomailError } from '#shared/errors.js'
import { generateScript, readRules, toBase64, HEADER, SCRIPT_NAME } from '../lib/generate.js'
import { fakeSieve, syntheticRules } from './sieve-fake.js'
import { TIMEOUTS, withTimeout } from '../lib/service.js'

const R = [
  { field: 'tocc', value: 'fsb@fsb.example', folder: 'Lists.FSB' },
  { field: 'subject', value: '[Homebrew_PCBs]', folder: 'Lists.HomebrewPCB' }
]

// test/setup.js also loads core's server/utils, whose defineApiRoute reads
// core's sessions. Set the stubs first, then load the routes, so they are
// built with the stub defineApiRoute.
setServerStubs({ sieve: fakeSieve() })
const { default: getHandler } = await import('../server/api/filters.get.js')
const { default: putHandler } = await import('../server/api/filters.put.js')

let sieve
const use = opts => {
  sieve = fakeSieve(opts)
  setServerStubs({ sieve })
}

describe('GET /api/filters', () => {
  it('returns no rules when there is no script', async () => {
    use()
    const res = await callRoute(get, getHandler)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ readOnly: false, rules: [], script: null })
  })

  it('returns the rules from the active boomail script', async () => {
    use({ scripts: { boomail: generateScript(R) }, active: 'boomail' })
    const res = await callRoute(get, getHandler)
    expect(res.body).toEqual({ readOnly: false, rules: R, script: null })
  })

  it('edits an inactive boomail script when no script is active', async () => {
    use({ scripts: { boomail: generateScript(R) } })
    expect((await callRoute(get, getHandler)).body.rules).toEqual(R)
  })

  it('opens a script edited elsewhere read-only', async () => {
    const own = 'require "fileinto";\r\nif true { keep; }\r\n'
    use({ scripts: { boomail: own }, active: 'boomail' })
    expect((await callRoute(get, getHandler)).body).toEqual({ readOnly: true, rules: [], script: own })
  })

  it('opens another active script read-only', async () => {
    use({ scripts: { roundcube: 'keep;\r\n', boomail: generateScript(R) }, active: 'roundcube' })
    expect((await callRoute(get, getHandler)).body).toEqual({ readOnly: true, rules: [], script: 'keep;\r\n' })
  })

  it('opens rules that fail the schema read-only', async () => {
    const script = `${HEADER}${toBase64(JSON.stringify({ v: 1, rules: [['nope', 'x', 'F']] }))}\r\n`
    use({ scripts: { boomail: script }, active: 'boomail' })
    expect((await callRoute(get, getHandler)).body.readOnly).toBe(true)
  })

  it('needs a session', async () => {
    use()
    const res = await callRoute(get, getHandler, { session: null })
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
  })
})

describe('PUT /api/filters', () => {
  beforeEach(() => use())

  it('checks, puts and activates the script', async () => {
    const res = await callRoute(put, putHandler, { body: { rules: R } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ rules: R })
    expect(sieve.state).toMatchObject({ active: SCRIPT_NAME, puts: 1, checks: 1 })
    expect(readRules(sieve.store.get(SCRIPT_NAME))).toEqual(R)
    expect((await callRoute(get, getHandler)).body.rules).toEqual(R)
  })

  it('saves an empty list', async () => {
    const res = await callRoute(put, putHandler, { body: { rules: [] } })
    expect(res.body).toEqual({ rules: [] })
    expect(readRules(sieve.store.get(SCRIPT_NAME))).toEqual([])
  })

  it('needs the X-Boomail header', async () => {
    const res = await callRoute(put, putHandler, { body: { rules: R }, headers: { 'x-boomail': '0' } })
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('CSRF')
  })

  it('refuses a bad body', async () => {
    const res = await callRoute(put, putHandler, { body: { rules: [{ field: 'x', value: 'a', folder: 'F' }] }, raw: true })
    expect(res.status).toBe(400)
    expect(res.body.error.field).toMatch(/^rules\[0\]/)
  })

  it('needs a header name for a header rule', async () => {
    const res = await callRoute(put, putHandler, { body: { rules: [R[0], { field: 'header', value: 'a', folder: 'F' }] } })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'rules[1].header' })
    expect(sieve.state.puts).toBe(0)
  })

  it('refuses line breaks in the text', async () => {
    const res = await callRoute(put, putHandler, { body: { rules: [{ field: 'from', value: 'a\nb', folder: 'F' }] } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'rules[0].value' })
  })

  it('names the rule that CHECKSCRIPT refused', async () => {
    const rules = [...R, { field: 'subject', value: 'BAD', folder: 'F' }]
    const res = await callRoute(put, putHandler, { body: { rules } })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'SIEVE_ERROR', field: 'rules[2]' })
    expect(res.body.error.message).toMatch(/^Rule 3: unknown test/)
    expect(sieve.state.puts).toBe(0)
    expect(sieve.state.active).toBe(null)
  })

  it('has no field when the error is outside the rules', async () => {
    sieve.checkScript = async () => ({ ok: false, errors: [{ line: 1, message: 'bad header' }] })
    const res = await callRoute(put, putHandler, { body: { rules: R } })
    expect(res.body.error.code).toBe('SIEVE_ERROR')
    expect(res.body.error.field).toBeUndefined()
  })

  it('names the rule that PUTSCRIPT refused', async () => {
    sieve.putScript = async (name, content) => {
      const line = content.split('\r\n').findIndex(l => l.startsWith('if header :contains "subject"')) + 1
      throw new BoomailError('SIEVE_ERROR', 'error in script', { detail: { line } })
    }
    const res = await callRoute(put, putHandler, { body: { rules: R } })
    expect(res.body.error).toMatchObject({ code: 'SIEVE_ERROR', field: 'rules[1]' })
  })

  it('passes on a mail server failure', async () => {
    sieve.setActive = async () => { throw new BoomailError('MAIL_SERVER', 'ManageSieve is down.') }
    const res = await callRoute(put, putHandler, { body: { rules: R } })
    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('MAIL_SERVER')
  })

  it('will not overwrite a script edited elsewhere', async () => {
    use({ scripts: { boomail: 'keep;\r\n' }, active: 'boomail' })
    const res = await callRoute(put, putHandler, { body: { rules: R } })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('SIEVE_READONLY')
    expect(sieve.store.get('boomail')).toBe('keep;\r\n')
  })

  it('replaces a script edited elsewhere when asked', async () => {
    use({ scripts: { boomail: 'keep;\r\n' }, active: 'boomail' })
    const res = await callRoute(put, putHandler, { body: { rules: R, replace: true } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ rules: R })
    expect(readRules(sieve.store.get('boomail'))).toEqual(R)
    expect((await callRoute(get, getHandler)).body).toEqual({ readOnly: false, rules: R, script: null })
  })

  it('replaces another active script and makes boomail active', async () => {
    use({ scripts: { roundcube: 'keep;\r\n' }, active: 'roundcube' })
    const res = await callRoute(put, putHandler, { body: { rules: [], replace: true } })
    expect(res.status).toBe(200)
    expect(sieve.state.active).toBe('boomail')
    expect(sieve.store.get('roundcube')).toBe('keep;\r\n')
    expect((await callRoute(get, getHandler)).body.readOnly).toBe(false)
  })

  it('still checks the rules when replacing', async () => {
    use({ scripts: { boomail: 'keep;\r\n' }, active: 'boomail' })
    const res = await callRoute(put, putHandler, { body: { rules: [{ field: 'subject', value: 'BAD', folder: 'F' }], replace: true } })
    expect(res.body.error).toMatchObject({ code: 'SIEVE_ERROR', field: 'rules[0]' })
    expect(sieve.store.get('boomail')).toBe('keep;\r\n')
  })

  it('refuses with replace false', async () => {
    use({ scripts: { boomail: 'keep;\r\n' }, active: 'boomail' })
    const res = await callRoute(put, putHandler, { body: { rules: R, replace: false } })
    expect(res.body.error.code).toBe('SIEVE_READONLY')
  })

  it('saves and loads 1,700 rules', async () => {
    const rules = syntheticRules(1700)
    const t0 = performance.now()
    const res = await callRoute(put, putHandler, { body: { rules } })
    expect(res.status).toBe(200)
    expect((await callRoute(get, getHandler)).body.rules).toEqual(rules)
    expect(performance.now() - t0).toBeLessThan(3000)
    const bytes = new TextEncoder().encode(sieve.store.get(SCRIPT_NAME)).length
    expect(bytes).toBeLessThan(1048576)
  })

  it('maps an error in rule 1,650 of 1,700', async () => {
    const rules = syntheticRules(1700)
    rules[1649] = { field: 'subject', value: 'BAD', folder: 'F' }
    const res = await callRoute(put, putHandler, { body: { rules } })
    expect(res.body.error).toMatchObject({ code: 'SIEVE_ERROR', field: 'rules[1649]' })
  })
})

describe('a ManageSieve that fails or never answers', () => {
  const hang = () => new Promise(() => {})
  const saved = { ...TIMEOUTS }
  beforeEach(() => { TIMEOUTS.load = 50; TIMEOUTS.save = 50 })
  afterEach(() => Object.assign(TIMEOUTS, saved))

  it('GET answers MAIL_SERVER in bounded time when listScripts hangs', async () => {
    use()
    sieve.listScripts = hang
    const t0 = performance.now()
    const res = await callRoute(get, getHandler)
    expect(performance.now() - t0).toBeLessThan(1000)
    expect(res.status).toBe(502)
    expect(res.body.error).toEqual({ code: 'MAIL_SERVER', message: 'The filter service did not answer. Try again in a minute.' })
  })

  it('GET answers in bounded time when getScript hangs', async () => {
    use({ scripts: { boomail: 'keep;' }, active: 'boomail' })
    sieve.getScript = hang
    const res = await callRoute(get, getHandler)
    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('MAIL_SERVER')
  })

  it('GET passes on a MAIL_SERVER error', async () => {
    use()
    sieve.listScripts = async () => { throw new BoomailError('MAIL_SERVER', 'ManageSieve is down.') }
    const res = await callRoute(get, getHandler)
    expect(res.status).toBe(502)
    expect(res.body.error).toEqual({ code: 'MAIL_SERVER', message: 'ManageSieve is down.' })
  })

  it('GET turns any other throw into INTERNAL', async () => {
    use()
    sieve.listScripts = async () => { throw new Error('socket closed') }
    const res = await callRoute(get, getHandler)
    expect(res.status).toBe(500)
    expect(res.body.error.code).toBe('INTERNAL')
  })

  it('PUT answers in bounded time when setActive hangs', async () => {
    use()
    sieve.setActive = hang
    const res = await callRoute(put, putHandler, { body: { rules: [] } })
    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('MAIL_SERVER')
  })

  it('withTimeout keeps the result when work is in time, and drops a late error', async () => {
    expect(await withTimeout(async () => 7, 50)).toBe(7)
    const late = withTimeout(() => new Promise((resolve, reject) => setTimeout(() => reject(new Error('late')), 80)), 20)
    await expect(late).rejects.toMatchObject({ code: 'MAIL_SERVER' })
    await new Promise(r => setTimeout(r, 100)) // no unhandled rejection from the late error
  })
})

