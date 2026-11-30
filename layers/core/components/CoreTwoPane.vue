<template lang="pug">
.two-pane(:class="`two-pane--${mode}`" :style="{ '--bm-folders-width': width + 'px' }" @keydown.esc="mode === 'drawer' && $emit('close')")
  bm-split-pane(:sizes="[width]" :min="min" :label="$t('core.resizeFolders')" @update:sizes="resized")
    template(#pane1)
      .pane.folders(
        :id="paneId"
        :role="mode === 'drawer' ? 'dialog' : null"
        :aria-modal="mode === 'drawer' ? 'true' : null"
        :aria-label="$t('core.folders')"
      )
        slot(name="folders")
    template(#pane2)
      .pane.main
        slot
  .backdrop(v-if="mode === 'drawer'" @click="$emit('close')")
</template>

<script>
// The default layout's two panes: the sidebar (the folder pane) on the left,
// with a splitter (drag it, or focus it and use the arrow keys), and the page
// on the right. Slots: folders, default. Only layouts/default.vue uses it;
// pages do not nest another one.
//
// mode: side (beside the page), hidden (collapsed), drawer (narrow window,
// open over the page with a backdrop; emits close on a backdrop tap or
// Escape) or closed (narrow window, drawer shut). The panes stay mounted in
// every mode, so the page and the folder tree keep their state; only CSS
// changes. In every mode but side the page takes the full width.
//
// The width is prefs layout.foldersWidth, the same on a desktop and a
// phone: the drawer takes it too (at most 85% of the window), so the folder
// pane is as wide in both, and a width dragged on a desktop shows in the
// drawer. A resize shows at once and is
// saved 400 ms after the last change (a drag end or a key), and at the
// latest when the pane goes away, so it is the same after a reload.

export const SAVE_DELAY = 400
const MIN = 120
const MAX = 800

const clamp = w => Math.min(MAX, Math.max(MIN, Math.round(w)))

export const SIDEBAR_ID = 'bm-sidebar'

export default {
  props: {
    mode: { type: String, default: 'side', validator: v => ['side', 'hidden', 'drawer', 'closed'].includes(v) }
  },
  emits: ['close'],
  data() {
    return { local: null, timer: null }
  },
  computed: {
    min() { return MIN },
    paneId() { return SIDEBAR_ID },
    stored() { return this.$prefs.get('layout').foldersWidth },
    width() { return this.local ?? this.stored }
  },
  beforeUnmount() {
    if (this.timer) this.save()
  },
  methods: {
    resized(sizes) {
      const w = clamp(sizes[0])
      this.local = w
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.save(), SAVE_DELAY)
    },
    async save() {
      clearTimeout(this.timer)
      this.timer = null
      const w = this.local
      if (w === null || w === this.stored) {
        this.local = null
        return
      }
      try {
        await this.$prefs.set('layout', { ...this.$prefs.get('layout'), foldersWidth: w })
        if (this.local === w) this.local = null
      } catch (err) {
        this.$toast(this.$t.error(err), { kind: 'error' })
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.two-pane
  position relative
  height 100%
  min-width 0

.pane
  height 100%
  overflow auto

.folders
  background var(--bm-folder-pane)
  color var(--bm-folder-text)

.main
  background var(--bm-background)

// Hidden or narrow: the page takes the whole width; the splitter goes away.
.two-pane--hidden, .two-pane--closed, .two-pane--drawer
  :deep(.bm-split-pane__sep)
    display none
.two-pane--hidden, .two-pane--closed
  :deep(.bm-split-pane__pane:first-child)
    display none

// The drawer: over the page, from the left, as wide as the pane beside the
// page (--bm-folders-width), at most 85% of the window.
.two-pane--drawer
  :deep(.bm-split-pane__pane:first-child)
    position absolute
    top 0
    bottom 0
    left 0
    z-index 20
    width unquote('min(var(--bm-folders-width), 85%)') !important
    flex none !important
    box-shadow 0 0 24px var(--bm-shadow)

.backdrop
  position absolute
  inset 0
  z-index 10
  background var(--bm-shadow)
  opacity 0.5
</style>
