// this.$prefs.
import { prefs } from '../stores/prefs.js'

export default defineNuxtPlugin({
  name: 'core:prefs',
  dependsOn: ['core:api'],
  setup() {
    return { provide: { prefs } }
  }
})
