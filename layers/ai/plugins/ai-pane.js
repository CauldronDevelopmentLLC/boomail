// The AI chat pane (4.B4): adds its text to this.$t and registers it as the
// right-hand aside (lib/pane/register.js). Core shows it while
// $session.ai.enabled is true.

import { setupPane } from '../lib/pane/register.js'

export default defineNuxtPlugin({
  name: 'ai:pane',
  dependsOn: ['core:registry', 'core:i18n', 'core:session'],
  setup(nuxtApp) {
    setupPane(nuxtApp.vueApp.config.globalProperties)
  }
})
