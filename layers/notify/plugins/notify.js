// Notify layer plugin: messages, the Notifications options panel, live
// counts, the title count and browser notifications.

import { watch } from 'vue'
import { OPTIONS_PANELS } from '#shared/routes.js'
import { folders } from '#layers/core/stores/folders.js'
import { onClear } from '#layers/core/stores/reset.js'
import messages from '../messages.js'
import messagesDe from '../messages.de.js'
import messagesIt from '../messages.it.js'
import messagesKa from '../messages.ka.js'
import messagesFi from '../messages.fi.js'
import messagesZh from '../messages.zh.js'
import NotifyOptions from '../components/NotifyOptions.vue'
import { installNotify, clearNotify } from '../stores/notify.js'

export default defineNuxtPlugin({
  name: 'notify',
  dependsOn: ['core:events', 'core:prefs', 'core:registry', 'core:i18n', 'core:session'],
  setup(nuxtApp) {
    const g = nuxtApp.vueApp.config.globalProperties
    g.$t.add('notify', messages)
    g.$t.add('notify', messagesDe, 'de')
    g.$t.add('notify', messagesIt, 'it')
    g.$t.add('notify', messagesKa, 'ka')
    g.$t.add('notify', messagesFi, 'fi')
    g.$t.add('notify', messagesZh, 'zh')
    // Under Options → General.
    g.$registry.registerOptionsSection({
      id: 'notifications', layer: 'notify', panel: OPTIONS_PANELS.general, component: NotifyOptions, order: 100
    })
    if (typeof window === 'undefined') return
    installNotify({ $events: g.$events, $prefs: g.$prefs, $t: g.$t, router: nuxtApp.$router, win: window, folders })
    onClear(() => clearNotify(window))
    watch(() => g.$session.loggedIn, on => { if (!on) clearNotify(window) })
  }
})
