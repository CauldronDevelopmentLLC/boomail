// this.$session. Loads the session once before the first page shows.
import { session } from '../stores/session.js'

export default defineNuxtPlugin({
  name: 'core:session',
  dependsOn: ['core:api', 'core:prefs'],
  async setup() {
    await session.ready()
    return { provide: { session } }
  }
})
