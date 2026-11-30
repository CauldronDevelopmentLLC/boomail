// What the ai-options plugin adds to core: the Options › AI texts and the
// panel. The panel shows once the session says the site has AI (ai.json),
// whether or not the user has turned it on: it is where they turn it on.
// Split from the plugin so tests can run it with the plugin stubs.
import { watch } from 'vue'
import { OPTIONS_PANELS } from '#shared/routes.js'
import messages from './messages.js'
import messagesDe from './messages.de.js'
import messagesIt from './messages.it.js'
import messagesKa from './messages.ka.js'
import messagesFi from './messages.fi.js'
import messagesZh from './messages.zh.js'
import AiPanel from '../../components/options/AiPanel.vue'

export const PANEL = Object.freeze({ id: OPTIONS_PANELS.ai, layer: 'ai', label: 'ai.options.nav', icon: 'assistant', order: 370 })

export const MESSAGES = Object.freeze({ en: messages, de: messagesDe, it: messagesIt, ka: messagesKa, fi: messagesFi, zh: messagesZh })

const prefixed = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [`options.${k}`, v]))

export function addMessages($t) {
  for (const [lang, m] of Object.entries(MESSAGES)) $t.add('ai', prefixed(m), lang)
}

// Returns a function that stops waiting for the session.
export function register({ $registry, $t, $session }) {
  addMessages($t)
  let added = false
  return watch(() => !!$session?.ai?.site, site => {
    if (!site || added) return
    added = true
    $registry.registerOptionsPanel({ ...PANEL, component: AiPanel })
  }, { immediate: true })
}
