<template lang="pug">
ol.ai-pane-timeline
  li(v-for="item in chat.items" :key="item.id" :class="'ai-item ai-item--' + item.kind" :data-kind="item.kind")
    template(v-if="item.kind === 'user'")
      span.ai-item__who {{ $t('ai.pane.you') }}
      p.ai-item__user {{ item.text }}
    template(v-else-if="item.kind === 'answer'")
      span.ai-item__who {{ $t('ai.pane.assistant') }}
      bm-markdown.ai-item__answer(:source="item.text")
        template(v-slot:citation="c")
          ai-citation(:cite="c.ref" :chat="chat" :settled="settled(item)")
    template(v-else-if="item.kind === 'tool'")
      .ai-item__line(:data-status="item.status")
        bm-spinner(v-if="item.status === 'running'" size="sm" :label="$t('ai.pane.tool.running')")
        bm-icon(v-else-if="item.status === 'error'" name="error" :title="$t('ai.pane.tool.error')")
        bm-icon(v-else name="success" :title="$t('ai.pane.tool.done')")
        span.ai-item__summary {{ toolText(item) }}
        span.ai-item__progress(v-if="item.progress") {{ $t('ai.pane.tool.progress', item.progress) }}
        bm-button.ai-item__more(
          v-if="item.status !== 'running'"
          :icon="item.expanded ? 'collapse' : 'expand'"
          size="sm"
          :title="$t(item.expanded ? 'ai.pane.step.hide' : 'ai.pane.step.show')"
          :pressed="!!item.expanded"
          data-action="step-details"
          @click="chat.toggleStep(item)"
        )
      ai-step-details(v-if="item.expanded" :item="item")
    template(v-else-if="item.kind === 'proposal'")
      ai-proposal-draft(v-if="item.proposal.kind === 'draft'" :item="item" :chat="chat")
      ai-proposal-moves(v-else-if="item.proposal.kind === 'moves'" :item="item" :chat="chat")
      ai-proposal-job(v-else :item="item" :chat="chat" :context="context")
    template(v-else-if="item.kind === 'memory'")
      .ai-item__line(:data-scope="item.scope")
        bm-icon(name="info")
        span {{ memoryText(item) }}
    template(v-else-if="item.kind === 'compacted'")
      .ai-item__line
        bm-icon(name="info")
        span {{ $t(item.auto ? 'ai.pane.compacted.auto' : 'ai.pane.compacted', { saved: count(item.saved) }) }}
    template(v-else-if="item.kind === 'pause'")
      .ai-item__line
        bm-icon(name="warning")
        span {{ $t('ai.pane.pause', { n: item.toolCalls }) }}
      .ai-item__actions(v-if="openPause && openPause.id === item.id")
        bm-button(icon="next" :label="$t('ai.pane.continue')" :title="$t('ai.pane.continue.tip')" data-action="continue" @click="chat.resume()")
        bm-button(icon="discard" :label="$t('ai.pane.stop')" :title="$t('ai.pane.stop.tip')" data-action="pause-stop" @click="chat.stop()")
    template(v-else-if="item.kind === 'stopped'")
      .ai-item__line(role="status")
        bm-icon(name="warning")
        span {{ $t('ai.pane.stopped.' + item.reason) }}
    template(v-else-if="item.kind === 'error'")
      .ai-item__line.ai-item__error(role="alert")
        bm-icon(name="error")
        span {{ $t('ai.pane.error', { message: errorText(item) }) }}
    template(v-else-if="item.kind === 'usage'")
      ai-pane-usage(:item="item" :chat="chat")
</template>

<script>
import { openPause } from '../../lib/pane/timeline.js'
import { formatCount } from '../../lib/pane/format.js'
import AiCitation from './AiCitation.vue'
import AiPaneUsage from './AiPaneUsage.vue'
import AiStepDetails from './AiStepDetails.vue'
import AiProposalDraft from '../proposals/AiProposalDraft.vue'
import AiProposalMoves from '../proposals/AiProposalMoves.vue'
import AiProposalJob from '../proposals/AiProposalJob.vue'

// The chat body: user messages, answers (Markdown with citation chips),
// tool steps (each opens to show its query and result), proposal cards, memory and compaction lines, the pause with
// Continue and Stop, Stopped with its reason, errors and the usage line.
export default {
  name: 'AiPaneTimeline',
  components: { AiCitation, AiPaneUsage, AiStepDetails, AiProposalDraft, AiProposalMoves, AiProposalJob },
  props: {
    chat: { type: Object, required: true },
    context: { type: Function, required: true }
  },
  computed: {
    openPause() {
      return openPause(this.chat)
    }
  },
  methods: {
    count(n) {
      return formatCount(n, this.$t.tag)
    },
    // An answer's citations are checked against done.refs once its turn ends.
    settled(item) {
      return item.turn < this.chat.turn || !this.chat.running
    },
    toolText(item) {
      if (item.name === 'unknown') return item.summary ? `${this.$t('ai.pane.tool.unknown')} ${item.summary}` : this.$t('ai.pane.tool.unknown')
      return item.summary
    },
    // Contact and domain memory name the address or domain, so a write that
    // text in a message asked for is plain to see.
    memoryText(item) {
      if (item.key) return this.$t('ai.pane.memory.keyed', { key: item.key, section: item.section })
      return this.$t('ai.pane.memory', { section: item.section })
    },
    errorText(item) {
      return typeof this.$t.error === 'function' ? this.$t.error({ code: item.code, message: item.message }) : item.message
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-pane-timeline
  display flex
  flex-direction column
  gap 0.5rem
  margin 0
  padding 0
  list-style none

.ai-item
  min-width 0

.ai-item__who
  display block
  font-size 0.75rem
  color var(--bm-muted)

.ai-item__user
  margin 0
  white-space pre-wrap

.ai-item--user
  align-self flex-end
  max-width 90%
  padding 0.375rem 0.625rem
  border-radius 0.5rem
  background var(--bm-alt-row)

.ai-item__line
  display flex
  align-items center
  gap 0.375rem
  font-size 0.875rem
  color var(--bm-muted)

.ai-item__summary
  min-width 0

.ai-item__progress
  white-space nowrap

.ai-item__more
  margin-left auto
  flex 0 0 auto

.ai-item__error
  color var(--bm-error)

.ai-item__actions
  display flex
  flex-wrap wrap
  gap 0.375rem
  margin-top 0.375rem
</style>
