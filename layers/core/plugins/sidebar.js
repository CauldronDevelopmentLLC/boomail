// The sidebar's session state and the narrow-window watch (stores/sidebar.js).
import { initSidebar } from '../stores/sidebar.js'

export default defineNuxtPlugin({
  name: 'core:sidebar',
  setup() {
    initSidebar()
  }
})
