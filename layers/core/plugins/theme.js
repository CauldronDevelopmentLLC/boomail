// Applies the user's theme at startup and on every change: sets
// <html data-theme="<id>"> and calls the Nuxt hook 'boomail:theme' with the
// id. The themes layer turns the id into colors (see lib/theme.js).
import { watch } from 'vue'
import { applyTheme } from '../lib/theme.js'
import { session } from '../stores/session.js'

export default defineNuxtPlugin({
  name: 'core:theme',
  dependsOn: ['core:session'],
  setup(nuxtApp) {
    watch(() => session.prefs.theme, id => {
      const theme = applyTheme(id)
      nuxtApp.callHook('boomail:theme', theme)
    }, { immediate: true })
  }
})
