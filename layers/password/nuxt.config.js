// Layer "password". See README.md.

import { defineNuxtConfig } from 'nuxt/config'

export default defineNuxtConfig({
  runtimeConfig: {
    // The Dovecot passdb file. boomail needs group write access to it and
    // to its directory. Override with NUXT_PASSDB_PATH.
    passdbPath: '/var/www/etc/dovecot/passdb'
  }
})
