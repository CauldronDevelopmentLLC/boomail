// this.$registry: nav items, options panels, message actions, the sidebar,
// message list toolbar tools, views lent between layers and the right-hand
// aside (phase 4)
// (contract: shared/registries.js). Entries are checked and kept sorted by
// order. Registering the same id again replaces the entry.

import * as s from '#shared/schema.js'
import { REGISTRIES } from '#shared/registries.js'

export function createRegistry({ reactive = x => x, markRaw = x => x } = {}) {
  const lists = reactive({ nav: [], optionsPanels: [], optionsSections: [], messageActions: [], sidebars: [], listTools: [], views: [], asides: [] })

  const add = (kind, list) => entry => {
    const r = s.check(REGISTRIES[kind], entry)
    if (!r.ok) throw new Error(`Bad ${kind} entry ${entry?.id ?? ''}: ${r.errors.map(e => `${e.path || '(root)'} ${e.message}`).join('; ')}`)
    const v = r.value
    // A component object stays out of Vue's reactivity; a name (listTool) is kept as is.
    if (v.component && typeof v.component !== 'string') v.component = markRaw(v.component)
    if (v.tools) v.tools = markRaw(v.tools)
    lists[list] = [...lists[list].filter(x => x.id !== v.id), v].sort((a, b) => a.order - b.order)
    return v
  }

  return {
    registerNav: add('nav', 'nav'),
    registerOptionsPanel: add('optionsPanel', 'optionsPanels'),
    // A section at the end of another layer's options panel.
    registerOptionsSection: add('optionsSection', 'optionsSections'),
    registerMessageAction: add('messageAction', 'messageActions'),
    // The left pane on every page but bare ones. The lowest order wins.
    registerSidebar: add('sidebar', 'sidebars'),
    // A control in the message list toolbar: component is a global component name.
    registerListTool: add('listTool', 'listTools'),
    // A component one layer lends the others, by id (mail: 'message-list').
    registerView: add('view', 'views'),
    // The right-hand pane (the AI assistant). The lowest order entry whose
    // enabled() is true (or has none) shows.
    registerAside: add('aside', 'asides'),
    get asides() { return lists.asides },
    get aside() { return lists.asides.find(a => !a.enabled || a.enabled()) || null },
    get views() { return lists.views },
    // The component for id, or null when no built layer offers it.
    view(id) { return lists.views.find(v => v.id === id)?.component || null },
    get nav() { return lists.nav },
    get sidebars() { return lists.sidebars },
    get sidebar() { return lists.sidebars[0] || null },
    get listTools() { return lists.listTools },
    get optionsPanels() { return lists.optionsPanels },
    get optionsSections() { return lists.optionsSections },
    sectionsFor(panel) { return lists.optionsSections.filter(x => x.panel === panel) },
    get messageActions() { return lists.messageActions }
  }
}
