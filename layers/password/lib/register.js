// Adds the password layer's text and its options panel. The plugin calls
// this with the app's global properties ($registry, $t).

import { OPTIONS_PANELS } from '#shared/routes.js'
import messages from './messages.js'
import messagesDe from './messages.de.js'
import messagesIt from './messages.it.js'
import messagesKa from './messages.ka.js'
import messagesFi from './messages.fi.js'
import messagesZh from './messages.zh.js'
import PasswordChangePanel from '../components/PasswordChangePanel.vue'

export function registerPassword({ $registry, $t }) {
  $t.add('password', messages)
  $t.add('password', messagesDe, 'de')
  $t.add('password', messagesIt, 'it')
  $t.add('password', messagesKa, 'ka')
  $t.add('password', messagesFi, 'fi')
  $t.add('password', messagesZh, 'zh')
  $registry.registerOptionsPanel({
    id: OPTIONS_PANELS.password,
    layer: 'password',
    label: 'password.title',
    icon: 'password',
    component: PasswordChangePanel,
    order: 900
  })
}
