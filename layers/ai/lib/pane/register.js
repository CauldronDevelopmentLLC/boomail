// What plugins/ai-pane.js does, without Nuxt, so tests can run it on the
// plugin stubs: add the pane's text to this.$t and register the pane as the
// right-hand aside. Core decides whether the pane shows: enabled() is true
// only while the session says AI is on for this user (a key is saved).

import AiPane from '../../components/pane/AiPane.vue'
import messages from './messages.js'
import messagesDe from './messages.de.js'
import messagesIt from './messages.it.js'
import messagesKa from './messages.ka.js'
import messagesFi from './messages.fi.js'
import messagesZh from './messages.zh.js'

export const ASIDE = Object.freeze({ id: 'assistant', layer: 'ai', label: 'ai.pane.label', icon: 'assistant', iconOff: 'assistantOff', order: 100 })

export const PANE_MESSAGES = Object.freeze({ en: messages, de: messagesDe, it: messagesIt, ka: messagesKa, fi: messagesFi, zh: messagesZh })

export function setupPane({ $registry, $t, $session }) {
  if ($t && typeof $t.add === 'function') {
    for (const [lang, msgs] of Object.entries(PANE_MESSAGES)) $t.add('ai', msgs, lang)
  }
  if ($registry && typeof $registry.registerAside === 'function') {
    $registry.registerAside({ ...ASIDE, component: AiPane, enabled: () => !!$session?.ai?.enabled })
  }
}
