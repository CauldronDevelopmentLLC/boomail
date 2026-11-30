// Applies the user's theme id. Core knows only the id; the themes layer
// turns it into colors. Core sets <html data-theme="<id>"> and tells
// listeners. The themes layer can listen in two ways:
//   import { onThemeChange } from '#layers/core/lib/theme.js'
//   nuxtApp.hook('boomail:theme', id => ...)
// "system" is the default and the fallback for an unknown id.

const listeners = new Set()
let current = null

export const DEFAULT_THEME = 'system'

export function applyTheme(id, doc = globalThis.document) {
  const theme = id || DEFAULT_THEME
  if (theme === current) return theme
  current = theme
  doc?.documentElement?.setAttribute('data-theme', theme)
  for (const fn of listeners) fn(theme)
  return theme
}

export const currentTheme = () => current

// fn(id) now (when a theme is set) and on every change. Returns off().
export function onThemeChange(fn) {
  listeners.add(fn)
  if (current) fn(current)
  return () => listeners.delete(fn)
}
