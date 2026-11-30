// Loads site themes once at startup. The directory comes from
// runtimeConfig.themesDir (env NUXT_THEMES_DIR), default /etc/boomail/themes.

import { initSiteThemes, DEFAULT_SITE_THEMES_DIR } from '../utils/site-themes.js'

export default defineNitroPlugin(() => {
  initSiteThemes(useRuntimeConfig().themesDir || DEFAULT_SITE_THEMES_DIR)
})
