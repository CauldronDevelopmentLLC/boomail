<template lang="pug">
footer.ai-pane-footer
  ul.ai-pane-footer__chips(v-if="chips.length" :aria-label="$t('ai.pane.chips')" data-part="chips")
    li.ai-pane-footer__chip(v-for="chip in chips" :key="chip.sig" :data-chip="chip.key")
      bm-chip(
        :label="$t(chip.label, chip.params)"
        removable
        :remove-title="$t('ai.pane.chip.remove', { name: $t(chip.label, chip.params) })"
        :data-action="'drop-' + chip.key"
        @remove="$emit('drop-chip', chip)"
      )
  .ai-pane-footer__input(@keydown="onKey")
    bm-textarea.ai-pane-footer__text(
      v-model="text"
      hide-label
      autosize
      :rows="2"
      :label="$t('ai.pane.input')"
      :placeholder="$t('ai.pane.input.placeholder')"
      data-control="input"
    )
    bm-button(
      v-if="chat.running"
      icon="discard"
      :label="$t('ai.pane.stop')"
      :title="$t('ai.pane.stop.tip')"
      data-action="stop"
      @click="chat.stop()"
    )
    bm-button(
      v-else
      icon="send"
      :label="$t('ai.pane.send')"
      :title="$t('ai.pane.send.tip')"
      :disabled="!canSend"
      data-action="send"
      @click="send"
    )
</template>

<script>
// The pane footer: the context chips (each can be removed for this
// message) and the input. Enter sends, Shift+Enter adds a line; Esc is
// handled by the pane.
export default {
  name: 'AiPaneFooter',
  props: {
    chat: { type: Object, required: true },
    chips: { type: Array, default: () => [] }
  },
  emits: ['send', 'drop-chip'],
  data() {
    return { text: '' }
  },
  computed: {
    canSend() {
      return !!this.text.trim() && !this.chat.busy
    }
  },
  methods: {
    send() {
      if (!this.canSend) return
      const t = this.text
      this.text = ''
      this.$emit('send', t)
    },
    onKey(e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
      if (e.target && e.target.tagName !== 'TEXTAREA') return
      e.preventDefault()
      this.send()
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-pane-footer
  display flex
  flex-direction column
  gap 0.375rem
  padding 0.5rem 0.75rem
  border-top 1px solid var(--bm-border)

.ai-pane-footer__chips
  display flex
  flex-wrap wrap
  gap 0.25rem
  margin 0
  padding 0
  list-style none

.ai-pane-footer__chip
  display flex
  max-width 100%
  min-width 0

.ai-pane-footer__input
  display flex
  align-items flex-end
  gap 0.375rem
  min-width 0

.ai-pane-footer__text
  flex 1 1 auto
  min-width 0
</style>
