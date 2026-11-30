<template lang="pug">
//- bm-compact-on-phone: on a phone the buttons show their icons only.
header.top-bar.bm-compact-on-phone
  nuxt-link.brand(:to="home" :title="$t('core.goInbox')")
    core-brand
  .sidebar-tools(v-if="hasSidebar")
    //- Show folders: pressed while the folder pane can be seen.
    bm-button.sidebar-toggle(
      icon="folders"
      :title="sidebarState.visible ? $t('core.hideFolders') : $t('core.showFolders')"
      :pressed="sidebarState.visible"
      :aria-controls="sidebarId"
      @click="sidebarState.toggle()"
    )
    component(v-if="$registry.sidebar.tools" :is="$registry.sidebar.tools")
  nav.nav(:aria-label="$t('core.mainNav')")
    template(v-for="item in $registry.nav" :key="item.id")
      //- The Agent toggle sits just before Options.
      template(v-if="item.id === TOGGLE_BEFORE")
        bm-button.aside-toggle(v-if="asideEntry" :icon="toggleIcon" :label="$t('core.agent')" :title="toggleTitle" :pressed="asideState.visible" :aria-controls="asideId" @click="asideState.toggle()")
      component.nav-widget(v-if="widget(item)" :is="widget(item)")
      //- A link with the button look; pressed while its section is open.
      bm-button.nav-item(v-else :icon="item.icon" :label="$t(item.label)" :to="item.to" :pressed="inSection(item)" :data-nav="item.id")
    //- No Options item: the toggle ends the nav.
    bm-button.aside-toggle(v-if="asideEntry && !hasToggleAnchor" :icon="toggleIcon" :label="$t('core.agent')" :title="toggleTitle" :pressed="asideState.visible" :aria-controls="asideId" @click="asideState.toggle()")
  .user
    span.address {{ $session.user }}
    bm-button.sign-out(icon="signOut" :label="$t('core.signOut')" :busy="busy" @click="signOut")
</template>

<script>
import { href } from '#shared/routes.js'
import { sidebar } from '../stores/sidebar.js'
import { SIDEBAR_ID } from './CoreTwoPane.vue'
import { aside, asideEntry } from '../stores/aside.js'
import { ASIDE_ID } from './CoreAside.vue'
import CoreBrand from './CoreBrand.vue'

// The nav item the Agent toggle (show or hide the aside) goes before.
const TOGGLE_BEFORE = 'options'

export default {
  components: { CoreBrand },
  data() {
    return { busy: false, TOGGLE_BEFORE }
  },
  computed: {
    home() { return href('mail') },
    hasSidebar() { return !!this.$registry.sidebar },
    sidebarState() { return sidebar },
    sidebarId() { return SIDEBAR_ID },
    asideEntry() { return asideEntry(this) },
    asideState() { return aside },
    asideId() { return ASIDE_ID },
    hasToggleAnchor() { return this.$registry.nav.some(i => i.id === TOGGLE_BEFORE) },
    // The Agent toggle: only while AI is on and an aside is registered.
    // Pressed while the pane can be seen.
    toggleIcon() {
      return this.asideState.visible ? this.asideEntry.icon : (this.asideEntry.iconOff || this.asideEntry.icon)
    },
    toggleTitle() {
      return this.asideState.visible ? this.$t('core.hideAssistant') : this.$t('core.showAssistant')
    }
  },
  methods: {
    // A nav item with component shows that globally registered component
    // (for example the search box). Without it, or when it is not
    // registered, the item is a link to item.to.
    widget(item) {
      if (!item.component) return null
      const all = this.$.appContext.components || {}
      const kebab = item.component.replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase())
      return all[item.component] || all[kebab] || null
    },
    // Pressed while any page of the item's section is open: Options stays
    // pressed on every options panel, not only on the one it links to.
    inSection(item) {
      const first = p => String(p || '').split(/[?#]/)[0].split('/').filter(Boolean)[0] || ''
      const section = first(item.to)
      return !!section && first(this.$route?.path) === section
    },
    async signOut() {
      this.busy = true
      try {
        await this.$session.logout()
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
// Wraps on a narrow window instead of pushing the page sideways.
.top-bar
  display flex
  flex-wrap wrap
  align-items center
  // One small gap between every button, Check to Compose included; only the
  // brand keeps more room after it.
  gap 0.25rem
  padding 0.25rem 0.75rem
  min-width 0
  background var(--bm-title-bar)
  color var(--bm-on-title-bar)

.brand
  display inline-flex
  align-items center
  margin-right 0.75rem
  color var(--bm-on-title-bar)
  text-decoration none
  white-space nowrap
  &:focus-visible
    outline 2px solid var(--bm-focus)
    outline-offset 2px
    border-radius 3px

// Show folders, then the sidebar's own tools (mail: check for new mail).
.sidebar-tools
  display flex
  align-items center
  gap 0.25rem

.nav
  display flex
  flex 1 1 auto
  flex-wrap wrap
  min-width 0
  gap 0.25rem

.nav-widget
  min-width 0
  max-width 100%

.user
  display flex
  align-items center
  gap 0.5rem
  min-width 0
  margin-left auto

.address
  opacity 0.85
  min-width 0
  overflow hidden
  text-overflow ellipsis
  white-space nowrap

// A phone: icons only on every button (the kit's bm-compact-on-phone; the
// name stays the tooltip and the accessible name), no address; one line at
// 390 px.
@media (max-width: 699.98px)
  .top-bar
    padding 0.25rem 0.5rem
    column-gap 0.5rem
  .address
    display none

@media print
  .top-bar
    display none
</style>
