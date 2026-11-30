// Whether the right-hand aside (the AI assistant) shows. Like the sidebar
// (stores/sidebar.js): remembered for the browser session in
// sessionStorage, never in prefs; the saved width is not touched.
//   Wide window: the pane sits right of the page; toggle() hides or shows it.
//   Narrow window (under 700 px): it starts closed and opens over the page,
//   as a bottom sheet in portrait and a right drawer in landscape. Unlike
//   the folder drawer it stays open on navigation (a citation opens the
//   reader behind it); the top bar toggle closes it. Opening it closes
//   the folder drawer, and the layout closes it when the folder drawer opens.

import { reactive } from 'vue'
import { NARROW_QUERY, sidebar } from './sidebar.js'

export const STORAGE_KEY = 'boomail:aside'
export const PORTRAIT_QUERY = '(orientation: portrait)'

export const aside = reactive({
  collapsed: false, // wide windows: the user hid the pane
  narrow: false, // the window is under 700 px
  portrait: false, // narrow windows: taller than wide (bottom sheet)
  sheetOpen: false, // narrow windows: the sheet or drawer is open

  // The pane can be seen now.
  get visible() {
    return aside.narrow ? aside.sheetOpen : !aside.collapsed
  },

  // side: beside the page; hidden: collapsed; sheet: bottom sheet; drawer:
  // right drawer; closed: narrow window, shut.
  get mode() {
    if (aside.narrow) return aside.sheetOpen ? (aside.portrait ? 'sheet' : 'drawer') : 'closed'
    return aside.collapsed ? 'hidden' : 'side'
  },

  toggle() {
    if (aside.narrow) {
      aside.sheetOpen = !aside.sheetOpen
      if (aside.sheetOpen) sidebar.close()
      return
    }
    aside.collapsed = !aside.collapsed
    save()
  },

  // Hides the pane, as the toggle does when it shows (the pane's own
  // Collapse): wide windows remember it for the session; on a phone the
  // sheet or drawer shuts. Never shows it.
  hide() {
    if (aside.narrow) {
      aside.sheetOpen = false
      return
    }
    if (aside.collapsed) return
    aside.collapsed = true
    save()
  },

  close() {
    aside.sheetOpen = false
  }
})

// The aside entry to show, or null: signed in, AI on for this user
// ($session.ai.enabled) and a registered entry whose enabled() is true.
// vm is a component (or { $session, $registry }).
export function asideEntry(vm) {
  return vm.$session?.loggedIn && vm.$session.ai?.enabled ? vm.$registry?.aside || null : null
}

let storage = null
let media = null
let orientation = null

function save() {
  try {
    if (aside.collapsed) storage?.setItem(STORAGE_KEY, 'collapsed')
    else storage?.removeItem(STORAGE_KEY)
  } catch {
    // Private mode or storage off: the state just is not remembered.
  }
}

const onMedia = e => {
  aside.narrow = !!e.matches
  aside.sheetOpen = false
}
// Turning the phone keeps the pane open; it just changes shape.
const onOrientation = e => {
  aside.portrait = !!e.matches
}

// Reads the session state and follows the window. Safe to call again
// (tests pass their own window).
export function initAside(win = typeof window === 'undefined' ? null : window) {
  media?.removeEventListener?.('change', onMedia)
  orientation?.removeEventListener?.('change', onOrientation)
  media = orientation = storage = null
  try {
    storage = win?.sessionStorage || null
  } catch {
    storage = null
  }
  let stored
  try {
    stored = storage?.getItem(STORAGE_KEY)
  } catch {
    // Storage off: start shown.
  }
  aside.collapsed = stored === 'collapsed'
  media = win?.matchMedia ? win.matchMedia(NARROW_QUERY) : null
  orientation = win?.matchMedia ? win.matchMedia(PORTRAIT_QUERY) : null
  aside.narrow = !!media?.matches
  aside.portrait = !!orientation?.matches
  aside.sheetOpen = false
  media?.addEventListener?.('change', onMedia)
  orientation?.addEventListener?.('change', onOrientation)
  return aside
}
