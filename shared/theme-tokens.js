// Theme token names. A theme JSON file sets one color for each token in
// THEME_TOKENS (see plan #spec-themes). The kit also uses NEUTRAL_TOKENS,
// which every theme may set and which otherwise derive from the theme
// tokens. Tokens become CSS custom properties: titleBar -> --bm-title-bar.

import * as s from './schema.js'

// SquirrelMail $color[n] -> token.
export const THEME_TOKENS = Object.freeze({
  titleBar: 0, // top bar
  error: 2, // errors, field warnings
  folderPane: 3, // left pane background
  background: 4, // list, reader, compose
  listHeader: 5, // list toolbar
  folderText: 6, // folder names, counts
  link: 7, // links, list actions
  text: 8, // body text
  accent: 10, // primary buttons, selection
  specialFolder: 11, // INBOX, Drafts, Sent, Trash
  altRow: 12, // every second message row
  quote1: 13, // quoted text
  quote2: 14, // deeper quotes
  noSelectFolder: 15 // group folders such as Lists
})

// Derived when a theme leaves them out.
export const NEUTRAL_TOKENS = Object.freeze({
  surface: 'background', // cards, menus, dialogs
  border: 'text', // borders and dividers (mixed toward background)
  muted: 'text', // secondary text (mixed toward background)
  focus: 'accent', // focus ring
  onAccent: 'background', // text on accent (primary buttons, selection)
  onTitleBar: 'background', // text on the top bar
  danger: 'error', // danger buttons
  success: 'accent', // success toasts
  shadow: 'text' // shadows (mostly transparent)
})

export const TOKEN_NAMES = Object.freeze([...Object.keys(THEME_TOKENS), ...Object.keys(NEUTRAL_TOKENS)])

export const cssVar = name => `--bm-${name.replace(/[A-Z]/g, c => '-' + c.toLowerCase()).replace(/(\d)/g, '-$1')}`

const color = s.string({ pattern: /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i })
const colorShape = {}
for (const k of Object.keys(THEME_TOKENS)) colorShape[k] = color
for (const k of Object.keys(NEUTRAL_TOKENS)) colorShape[k] = s.optional(color)

// A theme file. base: the color scheme the theme starts from. System has no
// colors file: it picks Light or Dark from the browser.
export const theme = s.object({
  id: s.string({ min: 1, max: 64, pattern: /^[a-z0-9][a-z0-9-]*$/ }),
  name: s.string({ min: 1, max: 100 }),
  base: s.oneOf(['light', 'dark']),
  source: s.optional(s.string({ max: 500 })), // where the colors came from
  colors: s.object(colorShape)
})
