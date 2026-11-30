// Layer "kit". See README.md.

import { fileURLToPath } from 'node:url'
import { defineNuxtConfig } from 'nuxt/config'

export default defineNuxtConfig({
  // Base font for the whole app.
  css: [fileURLToPath(new URL('./styles/base.styl', import.meta.url))]
})
