<template lang="pug">
span.bm-menu-button(@focusout="onFocusOut")
  bm-button(
    ref="trigger"
    :icon="icon"
    :label="label"
    :title="title"
    :size="size"
    :disabled="disabled"
    aria-haspopup="menu"
    :aria-expanded="open ? 'true' : 'false'"
    :aria-controls="open ? menuId : null"
    @click="toggle"
    @keydown="onTriggerKey"
  )
  ul.bm-menu(
    v-if="open"
    ref="menu"
    :class="{ 'bm-menu--end': align === 'end' }"
    :id="menuId"
    role="menu"
    :aria-label="label || title"
    @keydown="onMenuKey"
  )
    li.bm-menu__item(
      v-for="(item, i) in items"
      :key="item.id"
      ref="items"
      role="menuitem"
      :aria-disabled="item.disabled ? 'true' : null"
      :class="{ 'bm-menu__item--active': i === cursor, 'bm-menu__item--disabled': item.disabled }"
      :style="{ paddingLeft: (0.6 + (item.level || 0) * 1) + 'rem' }"
      tabindex="-1"
      @click="pick(i)"
      @mousemove="cursor = item.disabled ? cursor : i"
    )
      span.bm-menu__check
        component(v-if="item.checked" :is="checkIcon" :size="14" aria-hidden="true")
      bm-icon(v-if="item.icon" :name="item.icon")
      span.bm-menu__label {{ item.label }}
      span.bm-menu__sr(v-if="item.checked") , current
</template>

<script>
import { KIT_ICONS, isIconName } from '../icons.js'
import { nextId } from '../lib/id.js'
import BmButton, { SIZES, VARIANTS } from './BmButton.vue'
import BmIcon from './BmIcon.vue'

export default {
  name: 'BmMenuButton',
  components: { BmButton, BmIcon },
  props: {
    icon: { type: String, required: true, validator: isIconName },
    label: { type: String, default: '' },
    title: { type: String, default: '' },
    items: { type: Array, required: true },
    // variant: accepted for older call sites, draws nothing different.
    variant: { type: String, default: 'default', validator: v => VARIANTS.includes(v) },
    size: { type: String, default: 'md', validator: v => SIZES.includes(v) },
    disabled: { type: Boolean, default: false },
    // end: the menu lines up with the button's right edge.
    align: { type: String, default: 'start', validator: v => ['start', 'end'].includes(v) }
  },
  emits: ['select'],
  data() {
    return { open: false, cursor: -1, menuId: nextId('bm-menu'), typed: '', typedAt: 0 }
  },
  computed: {
    checkIcon() { return KIT_ICONS.check },
    enabled() { return this.items.map((it, i) => (it.disabled ? -1 : i)).filter(i => i >= 0) }
  },
  watch: {
    disabled(v) { if (v) this.close(false) }
  },
  beforeUnmount() {
    document.removeEventListener('pointerdown', this.onOutside, true)
  },
  methods: {
    toggle() {
      if (this.open) this.close(true)
      else this.show(this.firstChecked())
    },
    firstChecked() {
      const i = this.items.findIndex(it => it.checked && !it.disabled)
      return i >= 0 ? i : (this.enabled[0] ?? -1)
    },
    show(index) {
      if (this.disabled || !this.items.length) return
      this.open = true
      this.cursor = index
      document.addEventListener('pointerdown', this.onOutside, true)
      this.$nextTick(() => this.focusItem())
    },
    close(refocus) {
      if (!this.open) return
      this.open = false
      this.cursor = -1
      document.removeEventListener('pointerdown', this.onOutside, true)
      if (refocus) this.$nextTick(() => this.$refs.trigger?.$el?.focus())
    },
    focusItem() {
      const el = this.$refs.items?.[this.cursor]
      if (el) el.focus()
      else this.$refs.menu?.focus()
    },
    move(delta) {
      const list = this.enabled
      if (!list.length) return
      const at = list.indexOf(this.cursor)
      const next = at < 0 ? (delta > 0 ? 0 : list.length - 1) : (at + delta + list.length) % list.length
      this.cursor = list[next]
      this.focusItem()
    },
    pick(i) {
      const item = this.items[i]
      if (!item || item.disabled) return
      this.close(true)
      this.$emit('select', item.id)
    },
    onTriggerKey(e) {
      if (this.disabled) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        this.show(e.key === 'ArrowDown' ? this.firstChecked() : this.enabled[this.enabled.length - 1] ?? -1)
      }
    },
    onMenuKey(e) {
      switch (e.key) {
        case 'ArrowDown': e.preventDefault(); this.move(1); break
        case 'ArrowUp': e.preventDefault(); this.move(-1); break
        case 'Home': e.preventDefault(); this.cursor = this.enabled[0] ?? -1; this.focusItem(); break
        case 'End': e.preventDefault(); this.cursor = this.enabled[this.enabled.length - 1] ?? -1; this.focusItem(); break
        case 'Enter':
        case ' ': e.preventDefault(); this.pick(this.cursor); break
        case 'Escape': e.preventDefault(); e.stopPropagation(); this.close(true); break
        case 'Tab': this.close(false); break
        default:
          if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) this.typeAhead(e.key)
      }
    },
    // Typing letters jumps to the next item that starts with them.
    typeAhead(ch) {
      const now = Date.now()
      this.typed = (now - this.typedAt < 700 ? this.typed : '') + ch.toLowerCase()
      this.typedAt = now
      const n = this.items.length
      const from = this.typed.length > 1 ? this.cursor : this.cursor + 1
      for (let k = 0; k < n; k++) {
        const i = (Math.max(from, 0) + k) % n
        const it = this.items[i]
        if (!it.disabled && String(it.label).toLowerCase().startsWith(this.typed)) {
          this.cursor = i
          this.focusItem()
          return
        }
      }
    },
    onOutside(e) {
      if (!this.$el.contains(e.target)) this.close(false)
    },
    onFocusOut(e) {
      if (this.open && e.relatedTarget && !this.$el.contains(e.relatedTarget)) this.close(false)
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-menu-button
  position relative
  display inline-block
.bm-menu
  position absolute
  z-index 50
  top 100%
  left 0
  min-width 12rem
  max-height 22rem
  margin 0.25rem 0 0
  padding 0.25rem 0
  overflow-y auto
  list-style none
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  box-shadow 0 4px 16px var(--bm-shadow)
  &:focus
    outline none
.bm-menu--end
  left auto
  right 0
.bm-menu__item
  position relative
  display flex
  align-items center
  gap 0.4rem
  padding 0.3rem 0.75rem 0.3rem 0.6rem
  white-space nowrap
  cursor pointer
  &:focus
    outline none
.bm-menu__item--active
  background selected-bg()
  color var(--bm-text)
.bm-menu__item--disabled
  color var(--bm-muted)
  cursor default
.bm-menu__sr
  sr-only()
.bm-menu__check
  display inline-flex
  width 14px
  flex none
</style>
