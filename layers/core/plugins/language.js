// Follows the user's display.language after login: switches $t at once,
// sets <html lang> and remembers the language for the login page. Signed
// out, the language stays as it was (the one last used here).
import { watch } from 'vue'
import { session } from '../stores/session.js'
import { localeState, applyLanguage, rememberLanguage, normalizeLanguage } from '../lib/i18n.js'

export default defineNuxtPlugin({
  name: 'core:language',
  dependsOn: ['core:i18n', 'core:session'],
  setup() {
    watch(() => (session.loggedIn ? session.prefs.language : null), lang => {
      if (!lang) return
      localeState.locale = normalizeLanguage(lang)
      applyLanguage(localeState.locale)
      rememberLanguage(localeState.locale)
    }, { immediate: true })
  }
})
