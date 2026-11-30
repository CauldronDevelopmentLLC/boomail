// The theme picker options panel (shared/registries.js optionsPanel).

import { OPTIONS_PANELS } from '#shared/routes.js'
import ThemePicker from './components/ThemePicker.vue'

export const themePanel = Object.freeze({
  id: OPTIONS_PANELS.theme,
  layer: 'themes',
  label: 'themes.panel',
  icon: 'theme',
  component: ThemePicker,
  order: 20 // second, after General
})
