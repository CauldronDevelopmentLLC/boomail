// Client theme store: the theme list (built-in plus site themes) and the
// theme in use. A site theme with the same id as a built-in one wins.
// An unknown id means System.

import { reactive } from 'vue'
import { BUILTIN_THEMES, SYSTEM, SYSTEM_ID } from '../themes/index.js'
import { resolveTheme, describeChange } from '../lib/contrast.js'
import { themeCss, applyCss } from '../lib/css.js'

export function createThemeStore({ builtins = BUILTIN_THEMES, log = console, doc } = {}) {
  // wanted: the id from prefs. current: the id in use (wanted, or System).
  const state = reactive({ site: [], wanted: SYSTEM_ID, current: SYSTEM_ID })
  const cache = new Map()
  const getDoc = () => doc ?? (typeof document === 'undefined' ? null : document)

  function files() {
    const byId = new Map(builtins.map(t => [t.id, t]))
    for (const t of state.site) if (t.id !== SYSTEM_ID) byId.set(t.id, t)
    return [...byId.values()]
  }

  function resolved(id) {
    const file = files().find(t => t.id === id)
    if (!file) return null
    const hit = cache.get(id)
    if (hit && hit.file === file) return hit.value
    const value = resolveTheme(file)
    for (const c of value.changes) log.info?.(describeChange(id, c))
    cache.set(id, { file, value })
    return value
  }

  const store = {
    state,
    // [{ id, name, base?, system?, source? }]; System first.
    list() {
      return [SYSTEM, ...files().map(t => ({ id: t.id, name: t.name, base: t.base, source: t.source }))]
    },
    has: id => id === SYSTEM_ID || files().some(t => t.id === id),
    resolve: id => (id === SYSTEM_ID ? null : resolved(id)),
    // The id actually used for a wanted id.
    effectiveId: id => (store.has(id) ? id : SYSTEM_ID),
    css(id) {
      const use = store.effectiveId(id)
      if (use === SYSTEM_ID) return themeCss(resolved(SYSTEM.light), resolved(SYSTEM.dark))
      return themeCss(resolved(use))
    },
    setSite(themes) {
      state.site = Array.isArray(themes) ? themes : []
      store.apply()
    },
    // Uses the theme now. A site theme that has not loaded yet is used once it loads.
    select(id) {
      state.wanted = id || SYSTEM_ID
      store.apply()
      return state.current
    },
    apply() {
      state.current = store.effectiveId(state.wanted)
      applyCss(getDoc(), store.css(state.current), state.current)
    }
  }
  return store
}

export const themeStore = createThemeStore()
