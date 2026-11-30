// Adds the reader text to this.$t (track R2).

import messages from '../lib/reader/messages.js'
import messagesDe from '../lib/reader/messages.de.js'
import messagesIt from '../lib/reader/messages.it.js'
import messagesKa from '../lib/reader/messages.ka.js'
import messagesFi from '../lib/reader/messages.fi.js'
import messagesZh from '../lib/reader/messages.zh.js'

export default defineNuxtPlugin({
  name: 'mail:reader',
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
