// Registers the Folders section of Options and the layer's text with core.
import { registerFolders } from '../lib/register.js'

export default defineNuxtPlugin({
  name: 'folders:register',
  dependsOn: ['core:registry', 'core:i18n'],
  setup(nuxtApp) {
    const g = nuxtApp.vueApp.config.globalProperties
    registerFolders({ $registry: nuxtApp.$registry || g.$registry, $t: nuxtApp.$t || g.$t })
  }
})
