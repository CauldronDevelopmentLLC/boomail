// Every translation file matches its English messages file: the same keys,
// no extra keys, and the same {placeholders} in each text.
//   English: layers/core/messages/en.js and every layers/**/messages.js
//   Translations: core/messages/<lang>.js, else messages.<lang>.js beside it

import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listFiles, ROOT } from './files.js'
import { LANGUAGES } from '../shared/prefs/display.js'

const OTHER = LANGUAGES.filter(l => l !== 'en')

const ENGLISH = listFiles(['layers']).filter(p => !p.split('/').includes('test') &&
  (p === 'layers/core/messages/en.js' || /(^|\/)messages\.js$/.test(p)))

const translation = (en, lang) => (en === 'layers/core/messages/en.js' ? `layers/core/messages/${lang}.js` : en.replace(/\.js$/, `.${lang}.js`))

const load = async p => (await import(pathToFileURL(join(ROOT, p)).href)).default
const placeholders = text => [...new Set(String(text).match(/\{\w+\}/g) || [])].sort()

describe('messages files', () => {
  it('finds the English files', () => {
    expect(ENGLISH).toContain('layers/core/messages/en.js')
    expect(ENGLISH).toContain('layers/kit/messages.js')
    expect(ENGLISH.length).toBeGreaterThanOrEqual(12)
  })

  for (const en of ENGLISH) {
    for (const lang of OTHER) {
      const file = translation(en, lang)
      it(`${file} matches ${en}`, async () => {
        expect(existsSync(join(ROOT, file)), `${file} is missing`).toBe(true)
        const want = await load(en)
        const got = await load(file)
        const missing = Object.keys(want).filter(k => !Object.hasOwn(got, k) || got[k] === '')
        const extra = Object.keys(got).filter(k => !Object.hasOwn(want, k))
        const badParams = Object.keys(want).filter(k => Object.hasOwn(got, k) && got[k] !== '' &&
          placeholders(got[k]).join() !== placeholders(want[k]).join())
        expect({ missing, extra, badParams }).toEqual({ missing: [], extra: [], badParams: [] })
      })
    }
  }
})
