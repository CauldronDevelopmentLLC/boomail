// The options layer's own panels and nav item. Other layers add their panels
// (theme, password, notifications) with this.$registry.registerOptionsPanel().

import { markRaw } from 'vue'
import { href, OPTIONS_PANELS } from '#shared/routes.js'
import messages from './messages.js'
import messagesDe from './messages.de.js'
import messagesIt from './messages.it.js'
import messagesKa from './messages.ka.js'
import messagesFi from './messages.fi.js'
import messagesZh from './messages.zh.js'
import GeneralPanel from './components/options/GeneralPanel.vue'
import DisplayPanel from './components/options/DisplayPanel.vue'
import ComposePanel from './components/options/ComposePanel.vue'

export const LAYER = 'options'
export const FIRST_PANEL = OPTIONS_PANELS.general

// Order in the side list: General (language, time zone, date and hour
// format, notifications from notify, 10), Theme (themes, 20), Compose (name,
// signature, addresses and compose settings, 50), Messages (messages per
// page and list columns, 150), Folders (folders, 350), Filters (filters,
// 360), Password (password, 900).
export const PANELS = Object.freeze([
  { id: OPTIONS_PANELS.general, label: 'options.generalTab', icon: 'options', component: GeneralPanel, order: 10 },
  { id: OPTIONS_PANELS.compose, label: 'options.composeTab', icon: 'compose', component: ComposePanel, order: 50 },
  { id: OPTIONS_PANELS.display, label: 'options.displayTab', icon: 'display', component: DisplayPanel, order: 150 }
])

export const NAV = Object.freeze({
  id: 'options', label: 'options.nav', icon: 'options', to: href('options', { panel: FIRST_PANEL }), order: 900
})

// Adds the messages, the nav item and the panels. Called by the plugin with
// core's $registry and $t.
export function installOptions({ $registry, $t }) {
  $t.add(LAYER, messages)
  $t.add(LAYER, messagesDe, 'de')
  $t.add(LAYER, messagesIt, 'it')
  $t.add(LAYER, messagesKa, 'ka')
  $t.add(LAYER, messagesFi, 'fi')
  $t.add(LAYER, messagesZh, 'zh')
  $registry.registerNav({ ...NAV, layer: LAYER })
  for (const p of PANELS) $registry.registerOptionsPanel({ ...p, layer: LAYER, component: markRaw(p.component) })
}
