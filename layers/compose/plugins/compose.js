// Adds the compose layer's text, its top bar item and the reader toolbar's
// Reply, Reply all, Forward and Forward as attachment buttons, and Edit as
// new for messages in Sent and its subfolders.

import { href } from '#shared/routes.js'
import { underRole } from '#layers/core/lib/folder-order.js'
import messages from '../messages.js'
import messagesDe from '../messages.de.js'
import messagesIt from '../messages.it.js'
import messagesKa from '../messages.ka.js'
import messagesFi from '../messages.fi.js'
import messagesZh from '../messages.zh.js'

// Reader toolbar buttons. Each opens compose for the message on screen.
export const MESSAGE_ACTIONS = Object.freeze([
  { id: 'reply', mode: 'reply', label: 'compose.action.reply', icon: 'reply', order: 10 },
  { id: 'reply-all', mode: 'reply-all', label: 'compose.action.replyAll', icon: 'replyAll', order: 20 },
  { id: 'forward', mode: 'forward', label: 'compose.action.forward', icon: 'forward', order: 30 },
  { id: 'forward-attachment', mode: 'forward-attachment', label: 'compose.action.forwardAttachment', icon: 'forwardAttachment', order: 40 },
  { id: 'edit-as-new', mode: 'edit-as-new', label: 'compose.action.editAsNew', icon: 'editAsNew', order: 50, sentOnly: true }
])

// The folder is Sent (role sent) or one of its subfolders.
export const inSent = (folders, path) => underRole(folders, path, 'sent')

export function registerCompose({ $registry, $t }) {
  $t.add('compose', messages)
  $t.add('compose', messagesDe, 'de')
  $t.add('compose', messagesIt, 'it')
  $t.add('compose', messagesKa, 'ka')
  $t.add('compose', messagesFi, 'fi')
  $t.add('compose', messagesZh, 'zh')
  $registry.registerNav({ id: 'compose', layer: 'compose', label: 'compose.nav', icon: 'compose', to: href('compose'), order: 10 })
  for (const { id, mode, label, icon, order, sentOnly } of MESSAGE_ACTIONS) {
    $registry.registerMessageAction({
      id, layer: 'compose', label, icon, order,
      visible: ctx => !!ctx?.folder && !!ctx?.uid && (!sentOnly || inSent(ctx.folders, ctx.folder)),
      run: ctx => ctx.$router.push(href('compose', { mode, folder: ctx.folder, uid: ctx.uid }))
    })
  }
}

export default defineNuxtPlugin({
  name: 'compose:setup',
  dependsOn: ['core:registry', 'core:i18n'],
  setup(nuxtApp) {
    registerCompose(nuxtApp.vueApp.config.globalProperties)
  }
})
