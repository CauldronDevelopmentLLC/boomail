<template lang="pug">
.options-page(:class="{ 'options-page--names': names }")
  .options-top
    //- Phones only: the section menu shows icons; this shows their names too.
    bm-button.names-toggle(
      :icon="names ? 'previous' : 'next'"
      :title="names ? $t('options.hideNames') : $t('options.showNames')"
      :pressed="names"
      @click="toggleNames"
    )
    h2.title {{ $t('options.title') }}
  //- Phones: the section menu shows icons only until the toggle shows names.
  bm-tabs.options-tabs(
    v-if="tabs.length"
    :compact-on-phone="!names"
    :model-value="panel ? panel.id : ''"
    :tabs="tabs"
    orientation="vertical"
    :label="$t('options.title')"
    @update:model-value="go"
  )
    .options-section(v-if="panel")
      //- The action bar is mounted before the panel, so panels can teleport
      //- their Save and Cancel buttons into it.
      .options-head
        h3.section-title {{ panel.label }}
        .options-actions(:id="actionsId")
      .options-body
        component(:is="panel.component" :key="panel.id")
  bm-empty-state(v-else icon="options" :title="$t('options.empty')")
</template>

<script>
import { toRaw } from 'vue'
import { href, OPTIONS_PANEL_ALIASES } from '#shared/routes.js'
import { OPTIONS_ACTIONS } from '#shared/registries.js'

// The options host: one section per panel in this.$registry.optionsPanels,
// sorted by order. A panel whose layer is not built never registers, so its
// section does not appear. An old id (OPTIONS_PANEL_ALIASES) goes to its new
// section. An unknown /options/<panel> shows the first section.
//
// On a phone the section menu is a narrow column of icons (each with its
// name as tooltip and accessible name), so the section gets the width. The
// menu button above it shows the names too; that choice lasts for the
// browser session (sessionStorage). Desktops always show the names.
export const NAMES_KEY = 'boomail:options-names'

function readNames() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(NAMES_KEY) === '1'
  } catch {
    return false
  }
}

export default {
  name: 'OptionsPage',
  data() {
    return { actionsId: OPTIONS_ACTIONS, names: readNames() }
  },
  computed: {
    current() {
      return String(this.$route.params.panel || '')
    },
    tabs() {
      return this.$registry.optionsPanels.map(p => ({ id: p.id, label: this.$t(p.label), icon: p.icon }))
    },
    panel() {
      const list = this.$registry.optionsPanels
      const id = OPTIONS_PANEL_ALIASES[this.current] || this.current
      const p = list.find(x => x.id === id) || list[0]
      // The registry is reactive; the component itself must not be.
      return p ? { id: p.id, label: this.$t(p.label), component: toRaw(p.component) } : null
    }
  },
  watch: {
    // Fix the address bar for an old or unknown id.
    panel: {
      immediate: true,
      handler(p) {
        if (p && p.id !== this.current) this.$router.replace(href('options', { panel: p.id }))
      }
    }
  },
  methods: {
    toggleNames() {
      this.names = !this.names
      try {
        if (this.names) sessionStorage.setItem(NAMES_KEY, '1')
        else sessionStorage.removeItem(NAMES_KEY)
      } catch {
        // No storage: the choice lasts until the page goes away.
      }
    },
    go(id) {
      if (id !== this.current) this.$router.push(href('options', { panel: id }))
    }
  }
}
</script>

<style lang="stylus" scoped>
// The page fills the main area. Only the panel body scrolls (and the side
// list, when it is taller than the window), so large panels such as the
// filter editor and the folder manager get the full width and one scrollbar.
.options-page
  height 100%
  display flex
  flex-direction column
  overflow hidden
  padding 16px 20px 0
  box-sizing border-box
  color var(--bm-text)
  background var(--bm-background)

.options-top
  flex none
  display flex
  align-items center
  gap 4px
  margin 0 0 12px

.title
  margin 0
  font-size 1.2em

// Desktops: the menu always shows the names.
.options-top .names-toggle
  display none

.options-tabs
  flex 1 1 auto
  min-height 0
  align-items stretch

  :deep(.bm-tabs__list)
    overflow-y auto
    padding-bottom 16px

  // The panel area does not scroll itself: the header row (title and
  // actions) stays put and only .options-body scrolls.
  :deep(.bm-tabs__panel)
    display flex
    flex-direction column
    overflow hidden
    min-height 0

.options-section
  flex 1 1 auto
  display flex
  flex-direction column
  min-height 0

.options-head
  flex none
  display flex
  align-items center
  justify-content space-between
  flex-wrap wrap
  gap 8px 16px
  padding 0 4px 10px 8px
  border-bottom 1px solid var(--bm-border)

.section-title
  margin 0
  font-size 1.05em

.options-actions
  display flex
  align-items center
  gap 8px
  margin-left auto

// position relative: absolutely placed bits inside a panel (screen-reader
// labels, select chevrons) scroll with it instead of stretching the page.
.options-body
  flex 1 1 auto
  min-height 0
  position relative
  overflow auto
  padding 12px 4px 24px 8px

// Phones: no page margin, and the section menu is a column of icons (with
// the names when the menu button is pressed).
@media (max-width: 699.98px)
  .options-page
    padding 4px 4px 0
  .options-top
    margin-bottom 4px
    .names-toggle
      display inline-flex
  .title
    font-size 1.1em
  .options-page .options-tabs
    gap 6px
    :deep(.bm-tabs__list)
      min-width 0
      padding-bottom 8px
  .options-head
    padding 0 0 6px 2px
    gap 4px 8px
  .options-body
    padding 8px 0 16px 2px
</style>
