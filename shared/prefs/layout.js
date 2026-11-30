// Prefs section "layout" (layer core): the folder pane's width in pixels,
// and the AI pane's width (phase 4; the right-hand aside).
// The folder pane is always on the left; the list and the message view
// take turns in the rest of the window (no side-by-side reading pane).

import * as s from '../schema.js'

export const SECTION = 'layout'
export const OWNER = 'core'

export const schema = s.object({
  foldersWidth: s.optional(s.number({ int: true, min: 120, max: 800 }), 190),
  // Missing until the user resizes the AI pane; the pane is then
  // ASSISTANT_WIDTH wide. Not filled in, so a build without the AI layer
  // stores the same document as before.
  assistantWidth: s.optional(s.number({ int: true, min: 240, max: 1000 }))
})
export const ASSISTANT_WIDTH = 360
export const defaults = () => ({ foldersWidth: 190 })
