<template lang="pug">
section.theme-picker
  p.intro {{ $t('themes.intro') }}
  ul.cards
    li.card(v-for="t in cards" :key="t.id" :class="{ current: t.id === current }" :data-theme-id="t.id")
      .previews(aria-hidden="true")
        .mini(v-for="(p, i) in t.previews" :key="i" :style="p")
          .m-top
            span.m-logo
          .m-body
            .m-folders
              span.m-line.m-special
              span.m-line.m-folder
              span.m-line.m-folder
              span.m-line.m-noselect
            .m-list
              .m-head
              .m-row.m-sel
                span.m-line.m-on-accent
              .m-row
                span.m-line.m-text
              .m-row.m-alt
                span.m-line.m-link
              .m-row
                span.m-line.m-quote
      .meta
        bm-button(
          icon="theme"
          :label="t.name"
          :title="$t('themes.use', { name: t.name })"
          :pressed="t.id === current"
          :busy="saving === t.id"
          :disabled="!!saving"
          @click="pick(t)"
        )
        span.tag(v-if="t.id === current") {{ $t('themes.current') }}
        span.tag(v-else-if="t.site") {{ $t('themes.site') }}
      p.note(v-if="t.adjusted") {{ $t('themes.adjusted') }}
</template>

<script>
import { themeStore } from '../stores/themes.js'
import { SYSTEM, SYSTEM_ID } from '../themes/index.js'

// Built-in themes with generic names get them in the UI language. The other
// names (Slashdot, Dompie, ...) are proper names and stay as they are.
const NAME_KEYS = { [SYSTEM_ID]: 'themes.system', light: 'themes.lightHalf', dark: 'themes.darkHalf' }

function previewStyle(r) {
  const c = r.colors
  return {
    '--p-title': c.titleBar, '--p-on-title': c.onTitleBar, '--p-pane': c.folderPane, '--p-folder': c.folderText,
    '--p-special': c.specialFolder, '--p-noselect': c.noSelectFolder, '--p-bg': c.background, '--p-head': c.listHeader,
    '--p-text': c.text, '--p-link': c.link, '--p-alt': c.altRow, '--p-accent': c.accent, '--p-on-accent': c.onAccent,
    '--p-quote': c.quote1, '--p-border': c.border
  }
}

export default {
  name: 'ThemePicker',
  data() {
    return { saving: '' }
  },
  computed: {
    wanted() {
      return (this.$prefs.loaded && this.$prefs.get('display').theme) || SYSTEM_ID
    },
    current() {
      return themeStore.effectiveId(this.wanted)
    },
    cards() {
      return themeStore.list().map(t => {
        if (t.system) {
          return {
            id: t.id, name: this.$t(NAME_KEYS[t.id]), site: false, adjusted: false,
            previews: [previewStyle(themeStore.resolve(SYSTEM.light)), previewStyle(themeStore.resolve(SYSTEM.dark))]
          }
        }
        const r = themeStore.resolve(t.id)
        const site = themeStore.state.site.some(x => x.id === t.id)
        return {
          id: t.id, name: !site && NAME_KEYS[t.id] ? this.$t(NAME_KEYS[t.id]) : t.name, site,
          adjusted: r.changes.some(c => !c.derived), previews: [previewStyle(r)]
        }
      })
    }
  },
  methods: {
    async pick(t) {
      if (t.id === this.current || this.saving) return
      this.saving = t.id
      try {
        await this.$prefs.set('display', { ...this.$prefs.get('display'), theme: t.id })
        themeStore.select(t.id)
        this.$toast(this.$t('themes.saved', { name: t.name }), { kind: 'success' })
      } catch (e) {
        this.$toast(this.$t.error(e) || this.$t('themes.saveFailed'), { kind: 'error' })
      } finally {
        this.saving = ''
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.theme-picker
  color var(--bm-text)

.intro
  margin 0 0 1rem
  color var(--bm-muted)

.cards
  list-style none
  margin 0
  padding 0
  display grid
  grid-template-columns repeat(auto-fill, minmax(220px, 1fr))
  gap 1rem

.card
  border 1px solid var(--bm-border)
  border-radius 3px
  padding 0.6rem
  background var(--bm-surface)
  display flex
  flex-direction column
  gap 0.5rem
  &.current
    border-color var(--bm-accent)
    box-shadow 0 0 0 1px var(--bm-accent)

.previews
  display flex
  gap 4px

.mini
  flex 1
  min-width 0
  height 96px
  border 1px solid var(--p-border)
  border-radius 3px
  overflow hidden
  display flex
  flex-direction column
  background var(--p-bg)

.m-top
  height 14px
  background var(--p-title)
  display flex
  align-items center
  padding 0 4px

.m-logo
  width 24px
  height 4px
  border-radius 3px
  background var(--p-on-title)

.m-body
  flex 1
  display flex
  min-height 0

.m-folders
  width 32%
  background var(--p-pane)
  display flex
  flex-direction column
  gap 5px
  padding 6px 4px

.m-list
  flex 1
  display flex
  flex-direction column

.m-head
  height 9px
  background var(--p-head)

.m-row
  height 15px
  display flex
  align-items center
  padding 0 4px
  background var(--p-bg)
  &.m-alt
    background var(--p-alt)
  &.m-sel
    background var(--p-accent)

.m-line
  display block
  height 3px
  border-radius 3px
  width 70%

.m-special
  background var(--p-special)
.m-folder
  background var(--p-folder)
.m-noselect
  background var(--p-noselect)
.m-on-accent
  background var(--p-on-accent)
.m-text
  background var(--p-text)
.m-link
  background var(--p-link)
.m-quote
  background var(--p-quote)

.meta
  display flex
  align-items center
  gap 0.5rem
  flex-wrap wrap

.tag
  font-size 0.8rem
  color var(--bm-muted)

.note
  margin 0
  font-size 0.8rem
  color var(--bm-muted)
</style>
