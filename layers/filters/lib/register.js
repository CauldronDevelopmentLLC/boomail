// What the filters plugin adds to core: its text and the Filters and Safe
// senders panels in Options. Split from the plugin so tests can run it with the plugin stubs.
import { OPTIONS_PANELS } from '#shared/routes.js'
import messages from '../messages.js'
import messagesDe from '../messages.de.js'
import messagesIt from '../messages.it.js'
import messagesKa from '../messages.ka.js'
import messagesFi from '../messages.fi.js'
import messagesZh from '../messages.zh.js'
import FilterEditor from '../components/FilterEditor.vue'
import SafeSenders from '../components/SafeSenders.vue'

export const PANEL = Object.freeze({ id: OPTIONS_PANELS.filters, layer: 'filters', label: 'filters.nav', icon: 'filters', order: 360 })
// Safe senders: mail that skips Spam (plan "Spam whitelists").
export const SAFE_PANEL = Object.freeze({ id: OPTIONS_PANELS.safe, layer: 'filters', label: 'filters.safe.nav', icon: 'safe', order: 365 })

export function register({ $registry, $t }) {
  $t.add('filters', messages)
  $t.add('filters', messagesDe, 'de')
  $t.add('filters', messagesIt, 'it')
  $t.add('filters', messagesKa, 'ka')
  $t.add('filters', messagesFi, 'fi')
  $t.add('filters', messagesZh, 'zh')
  $registry.registerOptionsPanel({ ...PANEL, component: FilterEditor })
  $registry.registerOptionsPanel({ ...SAFE_PANEL, component: SafeSenders })
}
