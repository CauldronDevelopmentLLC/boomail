// Layer "themes". See README.md.

import { defineNuxtConfig } from 'nuxt/config'

export default defineNuxtConfig({
  // Site themes directory. Override with NUXT_THEMES_DIR.
  runtimeConfig: { themesDir: '/etc/boomail/themes' }
})
