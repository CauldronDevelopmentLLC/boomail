// The session store behind this.$session (contract: shared/plugins.js).
// login() and logout() talk to the API. logout() and every session end
// clear all stores and go to /login with router.replace (no sign-out page).

import { reactive } from 'vue'
import { onClear, clearStores } from './reset.js'
import { loadPrefs, onPrefsChange } from './prefs.js'
import { displayName } from '#shared/prefs/identities.js'
import { AI_OFF } from '#shared/api/session.js'

let api = null
let toLogin = async () => {}
let loading = null

const EMPTY_PREFS = () => ({ theme: 'system', language: 'en', timezone: 'America/Los_Angeles' })

export const session = reactive({
  checked: false, // GET /api/session has answered
  loggedIn: false,
  user: '',
  displayName: '',
  idleTimeout: 8 * 3600,
  prefs: EMPTY_PREFS(),
  // AI assistant (phase 4): site: Options › AI shows; enabled: the pane shows.
  ai: { ...AI_OFF },

  // Reloads the summary, for example after Options › AI saved a key.
  async refresh() {
    if (!session.loggedIn) return
    apply(await api.session.get())
  },

  async login(email, password) {
    const s = await api.auth.login({ email, password })
    apply(s)
    await loadPrefs().catch(err => console.error('boomail: loading prefs failed', err))
  },

  async logout() {
    try {
      await api.auth.logout({ noRedirect: true })
    } catch {
      // Signed out on the server already, or the server is gone: go to login anyway.
    }
    await signedOut()
  },

  // Loads the session once. Resolves to loggedIn.
  ready() {
    if (session.checked) return Promise.resolve(session.loggedIn)
    if (!loading) {
      loading = api.session.get({ noRedirect: true })
        .then(async s => {
          apply(s)
          await loadPrefs({ noRedirect: true }).catch(err => console.error('boomail: loading prefs failed', err))
        })
        .catch(err => {
          if (err?.status !== 401) console.error('boomail: loading the session failed', err)
          clearSession()
        })
        .then(() => {
          session.checked = true
          loading = null
          return session.loggedIn
        })
    }
    return loading
  }
})

function apply(s) {
  session.loggedIn = true
  session.checked = true
  session.user = s.user
  session.displayName = s.displayName
  session.idleTimeout = s.idleTimeout
  session.prefs = { ...s.prefs }
  session.ai = s.ai ? { site: s.ai.site, enabled: s.ai.enabled } : { ...AI_OFF }
}

export function clearSession() {
  session.loggedIn = false
  session.user = ''
  session.displayName = ''
  session.prefs = EMPTY_PREFS()
  session.ai = { ...AI_OFF }
}

// Clears every store and goes to the login page.
export async function signedOut() {
  clearStores()
  session.checked = true
  await toLogin()
}

export function configureSession({ api: a, toLogin: go }) {
  api = a
  if (go) toLogin = go
}

// Keep the summary in step when display or identities change.
onPrefsChange(doc => {
  if (!session.loggedIn) return
  session.prefs = { theme: doc.display.theme, language: doc.display.language, timezone: doc.display.timezone }
  session.displayName = displayName(doc.identities)
  // Turning AI off hides the pane at once; turning it on needs a key, so
  // Options › AI calls refresh() after it saved.
  if (doc.ai && doc.ai.enabled === false && session.ai.enabled) session.ai = { ...session.ai, enabled: false }
})

onClear(clearSession)
