<template lang="pug">
.layout-default
  core-top-bar(v-if="showBar")
  main.bm-main(:class="{ 'bm-main--aside': !!aside }")
    core-two-pane(v-if="entry" :mode="mode" @close="close")
      template(#folders)
        component(:is="entry.component" :key="entry.id")
      slot
    slot(v-else)
    core-aside(v-if="aside" :entry="aside" :mode="asideMode")
</template>

<script>
// The app shell: the top bar (when signed in, not on /login), then the
// registered sidebar (the folder pane) on the left and the page on the
// right, on every page. The layout stays mounted across pages, so the pane
// and its width stay put. Without a sidebar (a build without mail) the page
// is full width. Bare pages (login, print) use layouts/bare.vue instead.
//
// The sidebar can be hidden for the session (the top bar toggle). On a
// narrow window it opens as a drawer over the page and closes on any
// navigation (such as tapping a folder). The page stays mounted throughout.
//
// Phase 4: the registered aside (the AI assistant) on the right, only
// while $session.ai.enabled and an aside entry is enabled (asideEntry()).
// Without one the shell is exactly as before. See CoreAside.vue.
import { href } from '#shared/routes.js'
import { sidebar } from '../stores/sidebar.js'
import { aside, asideEntry } from '../stores/aside.js'

export default {
  computed: {
    showBar() {
      return this.$session.loggedIn && this.$route.path !== href('login')
    },
    entry() {
      return this.$session.loggedIn ? this.$registry.sidebar || null : null
    },
    // side: beside the page; hidden: collapsed; drawer: open over the page;
    // closed: narrow window, drawer shut.
    mode() {
      if (sidebar.narrow) return sidebar.drawerOpen ? 'drawer' : 'closed'
      return sidebar.collapsed ? 'hidden' : 'side'
    },
    aside() {
      return asideEntry(this)
    },
    asideMode() {
      return aside.mode
    },
    folderDrawerOpen() {
      return sidebar.narrow && sidebar.drawerOpen
    }
  },
  watch: {
    '$route.fullPath'() {
      sidebar.close()
    },
    // On a phone one overlay at a time: the folder drawer closes the aside.
    folderDrawerOpen(open) {
      if (open) aside.close()
    }
  },
  methods: {
    close() {
      sidebar.close()
    }
  }
}
</script>

<style lang="stylus" scoped>
.layout-default
  display flex
  flex-direction column
  flex 1
  min-height 0
  min-width 0

.bm-main
  flex 1
  min-height 0
  min-width 0
  overflow auto

// With the aside: the page (or the two panes) and the aside side by side.
// On a phone the aside lies over the page instead (CoreAside.vue).
.bm-main--aside
  position relative
  display flex
  overflow hidden
  > :deep(:not(.core-aside))
    flex 1 1 0
    min-width 0
    min-height 0
    overflow auto
</style>
