// Adds the search layer's text and its search box in the message list
// toolbar (components/SearchBox.global.vue), which filters the list as you
// type. The advanced search page is reached from the button by the box. The plugin calls this with core's plugins; tests
// call it with the stubs from shared/plugins.js.
// Also the reader toolbar's History button: all mail with the sender, or
// with the first recipient for a message in Sent (or under it).

import { href } from '#shared/routes.js'
import { underRole } from '#layers/core/lib/folder-order.js'
import messages from '../messages.js'
import messagesDe from '../messages.de.js'
import messagesIt from '../messages.it.js'
import messagesKa from '../messages.ka.js'
import messagesFi from '../messages.fi.js'
import messagesZh from '../messages.zh.js'

// The address the History button shows mail with, or ''.
export function historyWho(ctx) {
  const m = ctx?.message
  if (!m) return ''
  const list = underRole(ctx.folders, ctx.folder, 'sent') ? m.to : m.from
  return list?.find(a => a?.address)?.address || ''
}

export function registerSearch({ $registry, $t }) {
  $t.add('search', messages)
  $t.add('search', messagesDe, 'de')
  $t.add('search', messagesIt, 'it')
  $t.add('search', messagesKa, 'ka')
  $t.add('search', messagesFi, 'fi')
  $t.add('search', messagesZh, 'zh')
  $registry.registerListTool({ id: 'search', layer: 'search', component: 'SearchBox', order: 100 })
  $registry.registerMessageAction({
    id: 'history', layer: 'search', label: 'search.action.history', icon: 'history', order: 60,
    visible: ctx => !!historyWho(ctx),
    run: ctx => ctx.$router.push(href('correspondence', { who: historyWho(ctx) }))
  })
}
