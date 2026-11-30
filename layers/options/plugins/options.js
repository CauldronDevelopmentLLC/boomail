// Registers the options nav item and panels with core.
import { installOptions } from '../panels.js'

export default defineNuxtPlugin({
  name: 'options:panels',
  dependsOn: ['core:registry', 'core:i18n'],
  setup(nuxtApp) {
    const g = nuxtApp.vueApp.config.globalProperties
    installOptions({ $registry: nuxtApp.$registry ?? g.$registry, $t: nuxtApp.$t ?? g.$t })
  }
})
