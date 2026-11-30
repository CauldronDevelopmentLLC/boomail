// this.$registry. Other layers register in their own plugin:
//   defineNuxtPlugin({ name: 'mail:nav', dependsOn: ['core:registry'], setup(nuxtApp) {
//     nuxtApp.$registry.registerNav({ id: 'mail', layer: 'mail', label: 'mail.nav', icon: 'inbox', to: href('mail'), order: 10 })
//   } })
import { reactive, markRaw } from 'vue'
import { createRegistry } from '../lib/registry.js'

export default defineNuxtPlugin({
  name: 'core:registry',
  setup() {
    return { provide: { registry: createRegistry({ reactive, markRaw }) } }
  }
})
