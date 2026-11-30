// Entries that layers add to core's registries:
//   this.$registry.registerNav(entry)           top bar items
//   this.$registry.registerOptionsPanel(entry)  options sections
//   this.$registry.registerMessageAction(entry) reader toolbar buttons
//   this.$registry.registerSidebar(entry)       the left pane on every page
//   this.$registry.registerListTool(entry)      extra controls in the message list toolbar
//   this.$registry.registerView(entry)          a component one layer lends others (view(id))
//   this.$registry.registerAside(entry)         the right-hand pane (phase 4: the AI assistant)
// Core checks each entry against these schemas and sorts by order.
// icon is an action name from the kit's ACTION_ICONS, not a lucide name.
// label is a message key for this.$t().

import * as s from './schema.js'

const entryId = s.string({ min: 1, max: 64, pattern: /^[a-z0-9][a-z0-9-]*$/ })
const icon = s.string({ min: 1, max: 64 })
const label = s.string({ min: 1, max: 200 })
const order = s.optional(s.number({ int: true, min: 0, max: 10000 }), 500)
const layer = s.string({ min: 1, max: 32 })
const component = s.custom(v => v !== null && (typeof v === 'object' || typeof v === 'function'),
  'Must be a Vue component.')

export const navItem = s.object({
  id: entryId,
  layer,
  label,
  icon,
  to: s.string({ min: 1, max: 2000 }), // a path built with href() from routes.js
  component: s.optional(s.string({ min: 1, max: 100 })), // a globally registered component shown in the top bar instead of a link (for example the search box); to stays the fallback
  order
})

// The options page has an action bar at its top right, an element with id
// OPTIONS_ACTIONS. A panel puts its Save and Cancel (or Undo) buttons there
// with <Teleport to="#bm-options-actions">, never in a floating bar.
export const OPTIONS_ACTIONS = 'bm-options-actions'

export const optionsPanel = s.object({
  id: entryId, // the :panel part of /options/:panel
  layer,
  label,
  icon,
  component, // rendered in the options page body
  order
})

// A section another layer adds at the end of an options panel, such as the
// browser notification setting under Messages. panel is the panel's id
// (OPTIONS_PANELS); the section saves its own settings.
export const optionsSection = s.object({
  id: entryId,
  layer,
  panel: entryId,
  component, // rendered at the end of the panel's body
  order
})

// A reader toolbar button. run(ctx) does the work; ctx is
// { folder, uid, message, $api, $router }. visible(ctx) hides it when false.
export const messageAction = s.object({
  id: entryId,
  layer,
  label,
  icon,
  run: s.func(),
  visible: s.optional(s.func()),
  order
})

// The left pane, shown on every page except bare ones (login, print). The mail
// layer registers its folder pane here. The lowest order wins if several
// layers register one; with none (a build without mail) there is no left pane.
// tools, if given, is shown in the top bar just right of the Show folders
// toggle, whether or not the pane is showing (mail: check all folders for new mail).
export const sidebar = s.object({
  id: entryId,
  layer,
  component, // rendered in the left pane; it reads the route itself
  tools: s.optional(component),
  order
})

// A control in the message list toolbar, such as the search box. component is
// the name of a globally registered component; it gets the props
// { folder, filter, results } (the open folder, its quick filter text, and
// results: true when the list shows search results, folder then '') and may
// emit filter(text) to filter the list by Subject, From or To on the server.
export const listTool = s.object({
  id: entryId,
  layer,
  component: s.string({ min: 1, max: 100 }),
  order
})

// A component one layer offers the others, by id, so they use it without
// importing that layer (a build without it has no such view). The mail layer
// offers 'message-list': its message list for rows from any source (search):
// props { source } (see layers/mail/components/list/MailListPane.vue), emits
// open({ folder, uid }) and changed(). source.folder (optional, a folder path
// or '') is the folder the list reports to the page context; missing is ''.
export const view = s.object({
  id: entryId,
  layer,
  component,
  order
})

// The right-hand pane, the mirror of the sidebar (phase 4, plan #ai-ui). The
// AI layer registers its chat pane here. Core shows the lowest order entry
// whose enabled() is true (no enabled: always), with a toggle at the right
// end of the top bar: icon while the pane shows, iconOff while it is hidden,
// with core's own Hide assistant / Show assistant titles. Core remembers shown or hidden in sessionStorage and
// the width in prefs layout.assistantWidth; on a phone the pane is a bottom
// sheet (portrait) or a right drawer (landscape). With no entry, or none
// enabled, there is no pane and no toggle.
// The component stays mounted while the pane is hidden (CSS only). It may
// emit 'collapse' to hide the pane, as the toggle does.
export const aside = s.object({
  id: entryId,
  layer,
  component, // rendered in the pane; it reads this.$pageContext itself
  label, // the pane's name: its aria-label
  icon, // shown while the pane shows (AI: 'assistant')
  iconOff: s.optional(icon), // shown while it is hidden (AI: 'assistantOff'); default icon
  enabled: s.optional(s.func()), // () => boolean, read reactively (AI: on and a key saved)
  order
})

export const REGISTRIES = Object.freeze({ nav: navItem, optionsPanel, optionsSection, messageAction, sidebar, listTool, view, aside })
