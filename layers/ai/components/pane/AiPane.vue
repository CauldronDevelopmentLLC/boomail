<template lang="pug">
section.ai-pane(:aria-label="$t('ai.pane.label')" @keydown.esc="onEsc")
  ai-pane-header(:chat="chat" @collapse="$emit('collapse')")
  .ai-pane__body(v-if="chat.view === 'history'")
    ai-pane-history(:chat="chat")
  .ai-pane__body(v-else ref="body" role="log" aria-live="polite" :aria-label="$t('ai.pane.body')" :aria-busy="chat.running ? 'true' : 'false'")
    ai-pane-hint(v-if="!chat.items.length" :view="view")
    ai-pane-timeline(v-else :chat="chat" :context="contextFn")
    .ai-pane__working(v-if="chat.running")
      bm-spinner(size="sm" :label="$t('ai.pane.working')")
      span {{ $t('ai.pane.working') }}
  ai-pane-footer(
    v-if="chat.view !== 'history'"
    :chat="chat"
    :chips="chips"
    @send="send"
    @drop-chip="dropChip"
  )
</template>

<script>
import { chat } from '../../stores/chat.js'
import { contextChips, contextToSend } from '../../lib/pane/format.js'
import AiPaneHeader from './AiPaneHeader.vue'
import AiPaneHint from './AiPaneHint.vue'
import AiPaneTimeline from './AiPaneTimeline.vue'
import AiPaneFooter from './AiPaneFooter.vue'
import AiPaneHistory from './AiPaneHistory.vue'

// The AI chat pane (plan #ai-ui), rendered by core's aside host. It reads
// the page context itself and keeps the chat in stores/chat.js, so hiding
// and showing the pane keeps the chat. History (chat.view) swaps the chat
// for the saved chats list. Esc stops a running turn (closes the request)
// or a paused one, else leaves History. Collapse emits collapse for the host.
export default {
  name: 'AiPane',
  components: { AiPaneHeader, AiPaneHint, AiPaneTimeline, AiPaneFooter, AiPaneHistory },
  emits: ['collapse'],
  data() {
    return { chat, dropped: [] }
  },
  computed: {
    view() {
      return this.$pageContext?.view || ''
    },
    snapshot() {
      const pc = this.$pageContext
      if (!pc || typeof pc.snapshot !== 'function') return null
      // Read the parts so the chips follow the page.
      void [pc.view, pc.folder, pc.selection, pc.message, pc.draft]
      try {
        return pc.snapshot()
      } catch {
        return null
      }
    },
    chips() {
      return contextChips(this.snapshot).filter(c => !this.dropped.includes(c.sig))
    },
    contextFn() {
      return () => contextToSend(this.snapshot, new Set(this.dropped))
    }
  },
  watch: {
    'chat.seq'() { this.scrollDown() },
    'chat.items.length'() { this.scrollDown() },
    'chat.view'() { this.scrollDown() }
  },
  created() {
    chat.attach({ api: this.$api })
    let prefsAi = {}
    try {
      prefsAi = this.$prefs?.get('ai') || {}
    } catch { /* no ai prefs section */ }
    chat.loadModels(prefsAi)
  },
  methods: {
    async send(text) {
      const ok = chat.send(text, contextToSend(this.snapshot, new Set(this.dropped)))
      this.scrollDown()
      return ok
    },
    dropChip(chip) {
      if (!this.dropped.includes(chip.sig)) this.dropped.push(chip.sig)
    },
    onEsc(e) {
      if (chat.running) {
        e.preventDefault()
        chat.abort()
      } else if (chat.paused) {
        e.preventDefault()
        chat.stop()
      } else if (chat.view === 'history') {
        e.preventDefault()
        chat.showHistory(false)
      }
    },
    scrollDown() {
      this.$nextTick(() => {
        const el = this.$refs.body
        if (el) el.scrollTop = el.scrollHeight
      })
    }
  }
}
</script>

<style lang="stylus" scoped>
// Fits 320 px: nothing here has a fixed width, rows wrap, long words break.
.ai-pane
  display flex
  flex-direction column
  height 100%
  min-width 0
  min-height 0
  box-sizing border-box
  color var(--bm-text)
  background var(--bm-background)
  overflow-wrap anywhere

.ai-pane__body
  flex 1 1 auto
  min-height 0
  overflow-y auto
  padding 0.5rem 0.75rem
  display flex
  flex-direction column
  gap 0.5rem

.ai-pane__working
  display flex
  align-items center
  gap 0.5rem
  color var(--bm-muted)
  font-size 0.875rem

@media (max-width: 400px)
  .ai-pane__body
    padding 0.5rem
</style>
