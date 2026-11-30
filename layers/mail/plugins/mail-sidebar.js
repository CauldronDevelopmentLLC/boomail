// Registers the folder pane as the left pane on every page (track R1).
// Core's default layout renders the sidebar registry (shared/registries.js);
// the top bar shows its tools (check all folders for new mail).
// Also lends the message list to other layers as the 'message-list' view
// (search shows its results in it).

import MailFolderPane from '../components/folders/MailFolderPane.vue'
import MailCheckMail from '../components/folders/MailCheckMail.vue'
import MailListPane from '../components/list/MailListPane.vue'

export default defineNuxtPlugin({
  name: 'mail:sidebar',
  dependsOn: ['core:registry'],
  setup(nuxtApp) {
    const registry = nuxtApp.vueApp.config.globalProperties.$registry
    registry.registerSidebar({ id: 'folders', layer: 'mail', component: MailFolderPane, tools: MailCheckMail, order: 100 })
    registry.registerView({ id: 'message-list', layer: 'mail', component: MailListPane, order: 100 })
  }
})
