// Adds the password layer's text and its options panel.

import { registerPassword } from '../lib/register.js'

export default defineNuxtPlugin({
  name: 'password:panel',
  dependsOn: ['core:registry', 'core:i18n'],
  setup(nuxtApp) {
    registerPassword(nuxtApp.vueApp.config.globalProperties)
  }
})
