// Adds the folders layer's text and its Options section. Called from
// plugins/folders.js with core's $registry and $t.
import { OPTIONS_PANELS } from '#shared/routes.js'
import messages from './messages.js'
import messagesDe from './messages.de.js'
import messagesIt from './messages.it.js'
import messagesKa from './messages.ka.js'
import messagesFi from './messages.fi.js'
import messagesZh from './messages.zh.js'
import FoldersPanel from '../components/FoldersPanel.vue'

export const PANEL = Object.freeze({ id: OPTIONS_PANELS.folders, layer: 'folders', label: 'folders.panel', icon: 'folders', order: 350 })

export function registerFolders({ $registry, $t }) {
  $t.add('folders', messages)
  $t.add('folders', messagesDe, 'de')
  $t.add('folders', messagesIt, 'it')
  $t.add('folders', messagesKa, 'ka')
  $t.add('folders', messagesFi, 'fi')
  $t.add('folders', messagesZh, 'zh')
  $registry.registerOptionsPanel({ ...PANEL, component: FoldersPanel })
}
