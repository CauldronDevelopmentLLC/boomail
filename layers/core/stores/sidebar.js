// Whether the sidebar (the folder pane) shows. Temporary: remembered for the
// browser session in sessionStorage, never in prefs, and the saved width is
// not touched.
//   Wide window: the pane sits left of the page; toggle() hides or shows it.
//   Narrow window (under 700 px): the pane starts closed and opens as a
//   drawer over the page; close() (a backdrop tap, a folder tap, Escape or
//   any navigation) shuts it.

import { reactive } from 'vue'

export const STORAGE_KEY = 'boomail:sidebar'
export const NARROW_QUERY = '(max-width: 699.98px)'

export const sidebar = reactive({
  collapsed: false, // wide windows: the user hid the pane
  narrow: false, // the window is under 700 px
  drawerOpen: false, // narrow windows: the drawer is open

  // The pane can be seen now (beside the page, or as the open drawer).
  get visible() {
    return sidebar.narrow ? sidebar.drawerOpen : !sidebar.collapsed
  },

  toggle() {
    if (sidebar.narrow) {
      sidebar.drawerOpen = !sidebar.drawerOpen
      return
    }
    sidebar.collapsed = !sidebar.collapsed
    save()
  },

  close() {
    sidebar.drawerOpen = false
  }
})

let storage = null
let media = null

function save() {
  try {
    if (sidebar.collapsed) storage?.setItem(STORAGE_KEY, 'collapsed')
    else storage?.removeItem(STORAGE_KEY)
  } catch {
    // Private mode or storage off: the state just is not remembered.
  }
}

const onMedia = e => {
  sidebar.narrow = !!e.matches
  sidebar.drawerOpen = false
}

// Reads the session state and follows the window width. Safe to call again
// (tests pass their own window).
export function initSidebar(win = typeof window === 'undefined' ? null : window) {
  media?.removeEventListener?.('change', onMedia)
  media = null
  storage = null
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
  sidebar.collapsed = stored === 'collapsed'
  media = win?.matchMedia ? win.matchMedia(NARROW_QUERY) : null
  sidebar.narrow = !!media?.matches
  sidebar.drawerOpen = false
  media?.addEventListener?.('change', onMedia)
  return sidebar
}
