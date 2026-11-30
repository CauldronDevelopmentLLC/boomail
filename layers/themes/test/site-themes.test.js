import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSiteThemes, initSiteThemes, getSiteThemes } from '../server/utils/site-themes.js'
import { BUILTIN_THEMES } from '../themes/index.js'

const boo2 = BUILTIN_THEMES.find(t => t.id === 'boo2')
let dir
const log = () => {
  const l = { infos: [], warns: [] }
  l.info = m => l.infos.push(m)
  l.warn = m => l.warns.push(m)
  return l
}

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'bm-themes-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('site themes', () => {
  it('returns nothing when the directory is missing', async () => {
    const l = log()
    expect(await loadSiteThemes(join(dir, 'nope'), { log: l })).toEqual({ themes: [], errors: [] })
    expect(l.warns).toEqual([])
  })

  it('loads valid files, logs contrast changes and skips bad ones', async () => {
    await writeFile(join(dir, 'a-boo.json'), JSON.stringify({ ...boo2, id: 'boo', name: 'Boo' }))
    await writeFile(join(dir, 'b-broken.json'), '{ nope')
    await writeFile(join(dir, 'c-bad.json'), JSON.stringify({ ...boo2, id: 'bad', colors: { ...boo2.colors, text: 'black' } }))
    await writeFile(join(dir, 'd-system.json'), JSON.stringify({ ...boo2, id: 'system' }))
    await writeFile(join(dir, 'e-dup.json'), JSON.stringify({ ...boo2, id: 'boo', name: 'Boo again' }))
    await writeFile(join(dir, 'notes.txt'), 'ignored')
    const l = log()
    const r = await loadSiteThemes(dir, { log: l })
    expect(r.themes.map(t => t.id)).toEqual(['boo'])
    expect(r.errors.map(e => e.file.split('/').pop())).toEqual(['b-broken.json', 'c-bad.json', 'd-system.json', 'e-dup.json'])
    expect(r.errors[1].message).toMatch(/colors\.text/)
    expect(l.warns).toHaveLength(4)
    expect(l.infos.some(m => m.startsWith('theme boo: specialFolder'))).toBe(true)
  })

  it('keeps a site theme with a built-in id (it overrides in the store)', async () => {
    await writeFile(join(dir, 'dompie.json'), JSON.stringify({ ...boo2, id: 'dompie', name: 'Our Dompie' }))
    const r = await loadSiteThemes(dir, { log: log() })
    expect(r.themes[0]).toMatchObject({ id: 'dompie', name: 'Our Dompie' })
  })

  it('caches the startup load', async () => {
    await writeFile(join(dir, 'boo.json'), JSON.stringify({ ...boo2, id: 'boo', name: 'Boo' }))
    await initSiteThemes(dir, { log: log() })
    expect((await getSiteThemes()).map(t => t.id)).toEqual(['boo'])
    await initSiteThemes(join(dir, 'none'), { log: log() })
    expect(await getSiteThemes()).toEqual([])
  })
})
