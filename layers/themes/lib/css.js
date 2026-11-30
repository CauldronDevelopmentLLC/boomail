// Theme tokens as CSS custom properties (names from cssVar in
// shared/theme-tokens.js), written into one <style> element.

import { TOKEN_NAMES, cssVar } from '#shared/theme-tokens.js'

export const STYLE_ID = 'bm-theme'

// resolved: the result of resolveTheme(). Returns "color-scheme:...;--bm-...:...;"
export function themeDeclarations(resolved) {
  const lines = [`color-scheme:${resolved.base}`]
  for (const k of TOKEN_NAMES) lines.push(`${cssVar(k)}:${resolved.colors[k]}`)
  return lines.join(';') + ';'
}

// One theme, or for System a light block plus a dark block in a media query.
export function themeCss(resolved, darkForSystem) {
  const root = `:root{${themeDeclarations(resolved)}}`
  if (!darkForSystem) return root
  return `${root}\n@media (prefers-color-scheme: dark){:root{${themeDeclarations(darkForSystem)}}}`
}

// Writes the CSS into <style id="bm-theme"> and marks <html data-bm-theme>.
export function applyCss(doc, css, id) {
  if (!doc) return
  let el = doc.getElementById(STYLE_ID)
  if (!el) {
    el = doc.createElement('style')
    el.id = STYLE_ID
    doc.head.appendChild(el)
  }
  if (el.textContent !== css) el.textContent = css
  doc.documentElement.dataset.bmTheme = id
}
