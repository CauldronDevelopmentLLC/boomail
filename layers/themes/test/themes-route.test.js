import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callRoute, setServerStubs } from '#test/contract.js'
import { list } from '#shared/api/themes.js'
import handler from '../server/api/themes.get.js'
import { initSiteThemes } from '../server/utils/site-themes.js'
import { BUILTIN_THEMES } from '../themes/index.js'

const boo2 = BUILTIN_THEMES.find(t => t.id === 'boo2')
const quiet = { info() {}, warn() {} }
let dir

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bm-themes-route-'))
  setServerStubs()
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('GET /api/themes', () => {
  it('returns the site themes loaded at startup', async () => {
    await writeFile(join(dir, 'boo.json'), JSON.stringify({ ...boo2, id: 'boo', name: 'Boo' }))
    await writeFile(join(dir, 'bad.json'), '{')
    initSiteThemes(dir, { log: quiet })
    const res = await callRoute(list, handler)
    expect(res.status).toBe(200)
    expect(res.body.themes.map(t => t.id)).toEqual(['boo'])
  })

  it('returns an empty list when there are no site themes', async () => {
    initSiteThemes(join(dir, 'none'), { log: quiet })
    const res = await callRoute(list, handler)
    expect(res.body).toEqual({ themes: [] })
  })

  it('needs a session', async () => {
    const res = await callRoute(list, handler, { session: null })
    expect(res.status).toBe(401)
  })
})
