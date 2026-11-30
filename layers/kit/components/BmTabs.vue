<template lang="pug">
.bm-tabs(:class="'bm-tabs--' + orientation")
  .bm-tabs__list(:class="{ 'bm-compact-on-phone': compactOnPhone }" role="tablist" :aria-label="label" :aria-orientation="orientation" @keydown="onKey")
    button.bm-tabs__tab(
      v-for="tab in tabs"
      :key="tab.id"
      ref="tabs"
      type="button"
      role="tab"
      :id="tabId(tab.id)"
      :aria-selected="tab.id === modelValue ? 'true' : 'false'"
      :aria-controls="panelId"
      :tabindex="tab.id === focusId ? 0 : -1"
      :title="tab.label"
      :class="{ 'bm-tabs__tab--active': tab.id === modelValue, 'bm-tabs__tab--icon': !!tab.icon }"
      @click="activate(tab.id)"
    )
      bm-icon(v-if="tab.icon" :name="tab.icon" :size="16")
      span.bm-tabs__label {{ tab.label }}
  .bm-tabs__panel(:id="panelId" role="tabpanel" :aria-labelledby="tabId(modelValue)" tabindex="0")
    slot
</template>

<script>
import { nextId } from '../lib/id.js'
import BmIcon from './BmIcon.vue'

// Tabs with automatic activation: arrow keys move to the next tab and show it.
export default {
  name: 'BmTabs',
  components: { BmIcon },
  props: {
    modelValue: { type: String, required: true },
    tabs: { type: Array, required: true },
    orientation: { type: String, default: 'horizontal', validator: v => ['horizontal', 'vertical'].includes(v) },
    label: { type: String, required: true },
    // Phones: the tabs show their icons only. Only the tab list, not the panel.
    compactOnPhone: { type: Boolean, default: false }
  },
  emits: ['update:modelValue'],
  data() {
    return { uid: nextId('bm-tabs') }
  },
  computed: {
    panelId() { return this.uid + '-panel' },
    focusId() {
      return this.tabs.some(t => t.id === this.modelValue) ? this.modelValue : this.tabs[0]?.id
    }
  },
  methods: {
    tabId(id) { return `${this.uid}-tab-${id}` },
    activate(id) {
      if (id !== this.modelValue) this.$emit('update:modelValue', id)
    },
    onKey(e) {
      const prev = this.orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft'
      const next = this.orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight'
      const n = this.tabs.length
      if (!n) return
      const at = Math.max(0, this.tabs.findIndex(t => t.id === this.focusId))
      let to
      if (e.key === prev) to = (at - 1 + n) % n
      else if (e.key === next) to = (at + 1) % n
      else if (e.key === 'Home') to = 0
      else if (e.key === 'End') to = n - 1
      else return
      e.preventDefault()
      this.activate(this.tabs[to].id)
      this.$refs.tabs?.[to]?.focus()
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-tabs--vertical
  display flex
  gap 1rem
.bm-tabs__list
  display flex
  gap 0.25rem
  border-bottom 1px solid var(--bm-border)
.bm-tabs--vertical .bm-tabs__list
  flex-direction column
  flex none
  min-width 10rem
  border-bottom 0
  border-right 1px solid var(--bm-border)
// Tabs are not buttons: text with an underline (a bar on the right when
// vertical) under the selected one.
.bm-tabs__tab
  display inline-flex
  align-items center
  gap 0.4rem
  padding 0.45rem 0.8rem
  border 0
  border-bottom 2px solid transparent
  font inherit
  cursor pointer
  control-states('var(--bm-surface)', 'var(--bm-muted)', 'transparent', 'transparent')
  &:hover:not(:disabled)
    color var(--bm-text)
  &:focus-visible
    focus-ring()
.bm-tabs--vertical .bm-tabs__tab
  justify-content flex-start
  border-bottom 0
  border-right 2px solid transparent
  text-align left
.bm-tabs__tab--active
  color var(--bm-text)
  font-weight 600
  border-bottom-color var(--bm-focus)
.bm-tabs--vertical .bm-tabs__tab--active
  border-right-color var(--bm-focus)
  background selected-bg()
.bm-tabs__panel
  padding-top 0.75rem
  &:focus-visible
    focus-ring()
.bm-tabs--vertical .bm-tabs__panel
  flex 1 1 auto
  min-width 0
  padding-top 0
// Phones inside .bm-compact-on-phone: a tab with an icon shows the icon only.
@media (max-width: $phone-max)
  .bm-compact-on-phone .bm-tabs__tab--icon
    width $control-h
    padding 0
  .bm-compact-on-phone .bm-tabs__tab--icon .bm-tabs__label
    sr-only()
  // Vertical: a narrow rail of centred icons, one control high. The left
  // padding matches the selected tab's 2 px bar on the right, so the icon
  // sits in the middle of the tab.
  .bm-tabs--vertical .bm-compact-on-phone.bm-tabs__list
    min-width 0
  .bm-tabs--vertical .bm-compact-on-phone .bm-tabs__tab--icon
    justify-content center
    height $control-h
    padding 0 0 0 2px
</style>
