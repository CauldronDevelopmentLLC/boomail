// The aside's session state and the window watch (stores/aside.js).
import { initAside } from '../stores/aside.js'

export default defineNuxtPlugin({
  name: 'core:aside',
  setup() {
    initAside()
  }
})
