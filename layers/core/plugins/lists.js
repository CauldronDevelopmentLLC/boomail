// Notes the list the user is in after every navigation, so mail operations
// can go back to it (lib/return-to-list.js).
import { noteRoute, resetListOrigin } from '../lib/return-to-list.js'
import { onClear } from '../stores/reset.js'

export default defineNuxtPlugin({
  name: 'core:lists',
  setup(nuxtApp) {
    nuxtApp.$router.afterEach(to => noteRoute(to))
    onClear(resetListOrigin)
  }
})
