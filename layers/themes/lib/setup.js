// Plugin setup, kept apart from the Nuxt plugin so tests can run it with the
// stubs from shared/plugins.js. g: app.config.globalProperties.

import { watch } from 'vue'
import { themeStore } from '../stores/themes.js'
import { themePanel } from '../registration.js'
import messages from '../messages.js'
import messagesDe from '../messages.de.js'
import messagesIt from '../messages.it.js'
import messagesKa from '../messages.ka.js'
import messagesFi from '../messages.fi.js'
import messagesZh from '../messages.zh.js'

export function wantedTheme(g) {
  if (g.$prefs?.loaded) return g.$prefs.get('display')?.theme || 'system'
  return g.$session?.prefs?.theme || 'system'
}

export function setupThemes(g, store = themeStore) {
  g.$t?.add?.('themes', messages)
  g.$t?.add?.('themes', messagesDe, 'de')
  g.$t?.add?.('themes', messagesIt, 'it')
  g.$t?.add?.('themes', messagesKa, 'ka')
  g.$t?.add?.('themes', messagesFi, 'fi')
  g.$t?.add?.('themes', messagesZh, 'zh')
  g.$registry?.registerOptionsPanel?.(themePanel)
  store.select(wantedTheme(g))
  const stops = [watch(() => wantedTheme(g), id => store.select(id))]
  // Site themes come from GET /api/themes (themes.list) after login.
  const list = g.$api?.themes?.list
  if (list) {
    stops.push(watch(() => g.$session?.loggedIn, async on => {
      if (!on) return
      try {
        store.setSite((await list()).themes)
      } catch {
        // Built-in themes still work.
      }
    }, { immediate: true }))
  }
  return () => stops.forEach(f => f())
}
