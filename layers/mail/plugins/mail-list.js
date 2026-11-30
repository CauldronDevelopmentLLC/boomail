// Adds the folder tree and message list text to this.$t (track R1).

import messages from '../lib/list/messages.js'
import messagesDe from '../lib/list/messages.de.js'
import messagesIt from '../lib/list/messages.it.js'
import messagesKa from '../lib/list/messages.ka.js'
import messagesFi from '../lib/list/messages.fi.js'
import messagesZh from '../lib/list/messages.zh.js'

export default defineNuxtPlugin({
  name: 'mail:list',
  dependsOn: ['core:i18n'],
  setup(nuxtApp) {
    const t = nuxtApp.vueApp.config.globalProperties.$t
    if (t && typeof t.add === 'function') {
      t.add('mail', messages)
      t.add('mail', messagesDe, 'de')
      t.add('mail', messagesIt, 'it')
      t.add('mail', messagesKa, 'ka')
      t.add('mail', messagesFi, 'fi')
      t.add('mail', messagesZh, 'zh')
    }
  }
})
