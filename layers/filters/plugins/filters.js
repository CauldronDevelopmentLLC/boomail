// Adds the Filters panel to Options and this layer's text.
import { register } from '../lib/register.js'

export default defineNuxtPlugin({
  name: 'filters:panel',
  dependsOn: ['core:registry', 'core:i18n'],
  setup(nuxtApp) {
    const g = nuxtApp.vueApp.config.globalProperties
    register({ $registry: nuxtApp.$registry || g.$registry, $t: nuxtApp.$t || g.$t })
  }
})
