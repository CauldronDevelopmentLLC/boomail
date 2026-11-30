// Applies the user's theme, registers the theme picker panel and loads site
// themes. Before login, and for an unknown id, the theme is System.

import { setupThemes } from '../lib/setup.js'

export default defineNuxtPlugin({
  name: 'themes:theme',
  dependsOn: ['core:api', 'core:session', 'core:prefs', 'core:registry', 'core:i18n'],
  setup(nuxtApp) {
    setupThemes(nuxtApp.vueApp.config.globalProperties)
  }
})
