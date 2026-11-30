// "Back to the list the user came from" after a mail operation: Send, Save
// draft, Discard in compose; Delete and Move in the message view.
//
// Core's lists plugin calls noteRoute() after every navigation. The last
// message list (/?folder=) or message view (/message?folder=) the user was
// in names the folder. The mail list store keeps each folder's page, so
// going to that folder's list shows the page the user left.
//
//   backToList(this.$router, folder)
//     folder: the folder that wins, such as the folder of the message
//     answered, forwarded or the draft reopened ('' for none). Else the
//     last list the user was in, else the list or message view the browser
//     came from (history.state.back), else INBOX.
//   The operation changed mail (a draft saved gets a new uid, a message
//   sent or deleted), so the list page loads that list fresh: it calls
//   takeListReload() when it opens.

import { href } from '#shared/routes.js'

const state = { folder: '', reload: false }

const first = v => (Array.isArray(v) ? v[0] : v)

// A folder from a route ({ path, query }), or '' when it is not a list or
// message view. The list of no folder is INBOX's.
export function folderOfRoute(route) {
  if (!route) return ''
  const f = first(route.query?.folder)
  const folder = typeof f === 'string' ? f : ''
  if (route.path === '/') return folder || 'INBOX'
  if (route.path === '/message') return folder
  return ''
}

export function noteRoute(route) {
  const f = folderOfRoute(route)
  if (f) state.folder = f
}

export function lastListFolder() {
  return state.folder
}

export function resetListOrigin() {
  state.folder = ''
  state.reload = false
}

// True once after backToList(): the list must not show cached rows.
export function takeListReload() {
  const r = state.reload
  state.reload = false
  return r
}

// The folder of the list or message view the browser came from
// (vue-router's history.state.back), or ''.
export function previousFolder() {
  const prev = typeof window !== 'undefined' ? window.history.state?.back : null
  if (typeof prev !== 'string') return ''
  try {
    const u = new URL(prev, 'http://x')
    return folderOfRoute({ path: u.pathname, query: { folder: u.searchParams.get('folder') || '' } })
  } catch {
    return ''
  }
}

export function listHref(folder = '') {
  const f = folder || state.folder || previousFolder()
  return f ? href('mail', { folder: f }) : href('mail')
}

export function backToList(router, folder = '') {
  state.reload = true
  return router.push(listHref(folder))
}
