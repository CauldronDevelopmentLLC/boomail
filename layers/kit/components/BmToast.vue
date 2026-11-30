<template lang="pug">
.bm-toast(
  :class="'bm-toast--' + kind"
  :role="kind === 'error' ? 'alert' : 'status'"
  :aria-live="kind === 'error' ? 'assertive' : 'polite'"
  @mouseenter="pause"
  @mouseleave="resume"
  @focusin="pause"
  @focusout="resume"
  @keydown.esc.stop="$emit('close')"
)
  bm-icon.bm-toast__icon(:name="kindIcon")
  span.bm-toast__message {{ message }}
  bm-button(
    v-if="actionLabel"
    :icon="actionIcon || 'next'"
    :label="actionLabel"
    @click="$emit('action')"
  )
  bm-button(icon="close" :title="kt('dismiss')" @click="$emit('close')")
</template>

<script>
import { kitText } from '../lib/text.js'
import { isIconName } from '../icons.js'
import BmButton from './BmButton.vue'
import BmIcon from './BmIcon.vue'

const KIND_ICONS = { info: 'info', success: 'success', error: 'error' }

// One status message. Emits close after timeout ms; hover or focus pauses it.
export default {
  name: 'BmToast',
  components: { BmButton, BmIcon },
  props: {
    message: { type: String, required: true },
    kind: { type: String, default: 'info', validator: v => ['info', 'success', 'error'].includes(v) },
    timeout: { type: Number, default: 5000 },
    actionLabel: { type: String, default: '' },
    actionIcon: { type: String, validator: v => !v || isIconName(v) }
  },
  emits: ['close', 'action'],
  data() {
    return { timer: null, left: 0, startedAt: 0 }
  },
  computed: {
    kindIcon() { return KIND_ICONS[this.kind] || 'info' }
  },
  watch: {
    timeout() { this.start(this.timeout) },
    message() { this.start(this.timeout) }
  },
  mounted() { this.start(this.timeout) },
  beforeUnmount() { this.stop() },
  methods: {
    kt(key, params) { return kitText(this, key, params) },
    start(ms) {
      this.stop()
      this.left = ms
      if (!ms || ms <= 0) return
      this.startedAt = Date.now()
      this.timer = setTimeout(() => {
        this.timer = null
        this.$emit('close')
      }, ms)
    },
    stop() {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
    },
    pause() {
      if (!this.timer) return
      this.stop()
      this.left = Math.max(1000, this.left - (Date.now() - this.startedAt))
    },
    resume(e) {
      if (e && e.type === 'focusout' && e.relatedTarget && this.$el.contains(e.relatedTarget)) return
      if (!this.timer && this.timeout > 0 && this.left > 0) this.start(this.left)
    }
  }
}
</script>

<style lang="stylus" scoped>
@import '../styles/kit.styl'

.bm-toast
  display flex
  align-items center
  gap 0.5rem
  box-sizing border-box
  max-width 32rem
  padding 0.4rem 0.4rem 0.4rem 0.75rem
  border 1px solid var(--bm-border)
  border-left-width 4px
  border-radius 3px
  background var(--bm-surface)
  color var(--bm-text)
  box-shadow 0 4px 16px var(--bm-shadow)
.bm-toast__message
  flex 1 1 auto
  min-width 0
.bm-toast--info
  border-left-color var(--bm-accent)
  .bm-toast__icon
    color var(--bm-accent)
.bm-toast--success
  border-left-color var(--bm-success)
  .bm-toast__icon
    color var(--bm-success)
.bm-toast--error
  border-left-color var(--bm-error)
  .bm-toast__icon
    color var(--bm-error)
</style>
