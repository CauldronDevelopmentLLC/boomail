// Every kit widget matches shared/kit-api.js: names, props, defaults,
// allowed values, emits and exposed methods. Reads the *_ALL lists, so it
// also checks the phase 4 widgets, props and icons.
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ACTION_ICONS as SHARED_ACTIONS,
  ICON_NAMES_ALL as ICON_NAMES,
  WIDGETS_ALL as WIDGETS,
  WIDGET_NAMES_ALL as WIDGET_NAMES
} from '#shared/kit-api.js'
import { ACTION_ICONS, LUCIDE, iconComponent } from '#layers/kit/icons.js'
import { KIT_COMPONENTS } from '#layers/kit/lib/widgets.js'

const TYPES = { String, Number, Boolean, Array, Object, Function }
const typeOf = t => (Array.isArray(t) ? t.map(x => TYPES[x]) : TYPES[t])
const sameType = (a, b) => JSON.stringify([a].flat().map(f => f.name)) === JSON.stringify([b].flat().map(f => f.name))

describe('kit-api contract', () => {
  it('has one component file per widget and no extras', () => {
    const dir = fileURLToPath(new URL('../components/', import.meta.url))
    const files = readdirSync(dir).filter(f => f.endsWith('.vue')).map(f => f.slice(0, -4)).sort()
    expect(files).toEqual([...WIDGET_NAMES].sort())
    expect(Object.keys(KIT_COMPONENTS).sort()).toEqual([...WIDGET_NAMES].sort())
  })

  it('re-exports ACTION_ICONS unchanged and resolves every icon name', () => {
    expect(ACTION_ICONS).toBe(SHARED_ACTIONS)
    for (const name of ICON_NAMES) expect(iconComponent(name), name).toBeTruthy()
    expect(iconComponent('not-an-icon')).toBeNull()
    expect(iconComponent('assistant')).toBe(LUCIDE.bot)
    expect(iconComponent('assistantOff')).toBe(LUCIDE['bot-off'])
    expect(Object.keys(LUCIDE).length).toBeLessThan(80)
  })

  for (const name of WIDGET_NAMES) {
    describe(name, () => {
      const spec = WIDGETS[name]
      const comp = KIT_COMPONENTS[name]

      it('has the contract props', () => {
        expect(Object.keys(comp.props).sort()).toEqual(Object.keys(spec.props).sort())
        for (const [prop, s] of Object.entries(spec.props)) {
          const p = comp.props[prop]
          expect(sameType(p.type, typeOf(s.type)), `${prop} type`).toBe(true)
          expect(!!p.required, `${prop} required`).toBe(!!s.required)
          if ('default' in s) {
            const d = typeof p.default === 'function' && p.type !== Function ? p.default() : p.default
            expect(d, `${prop} default`).toEqual(s.default)
          } else if (!s.required) {
            expect(p.default, `${prop} default`).toBeUndefined()
          }
          if (Array.isArray(s.values)) {
            for (const v of s.values) expect(p.validator(v), `${prop}=${v}`).toBe(true)
            expect(p.validator('not-a-value'), `${prop} rejects`).toBe(false)
          } else if (s.values === 'ICON_NAMES') {
            expect(p.validator('reply')).toBe(true)
            expect(p.validator('inbox')).toBe(true)
            expect(p.validator('assistant')).toBe(true)
            expect(p.validator('trash-2'), `${prop} rejects lucide names`).toBe(false)
          }
        }
      })

      it('has the contract emits', () => {
        expect([...(comp.emits || [])].sort()).toEqual(Object.keys(spec.emits).sort())
      })

      it('has the exposed methods', () => {
        for (const m of Object.keys(spec.exposes || {})) expect(typeof comp.methods[m], m).toBe('function')
      })
    })
  }
})
