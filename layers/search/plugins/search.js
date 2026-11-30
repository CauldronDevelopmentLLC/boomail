// Adds the search layer's text and its top bar item.

import { registerSearch } from '../lib/register.js'

export default defineNuxtPlugin({
  name: 'search:nav',
  dependsOn: ['core:registry', 'core:i18n'],
  setup(nuxtApp) {
    registerSearch(nuxtApp.vueApp.config.globalProperties)
  }
})
