// Adds Options › AI (key, model, memory and usage) and its texts.
import { register } from '../lib/options/register.js'

export default defineNuxtPlugin({
  name: 'ai:options',
  dependsOn: ['core:registry', 'core:i18n', 'core:session'],
  setup(nuxtApp) {
    const g = nuxtApp.vueApp.config.globalProperties
    register({
      $registry: nuxtApp.$registry || g.$registry,
      $t: nuxtApp.$t || g.$t,
      $session: nuxtApp.$session || g.$session
    })
  }
})
