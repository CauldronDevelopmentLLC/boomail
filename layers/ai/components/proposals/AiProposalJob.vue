<template lang="pug">
ai-card(
  kind="job"
  icon="search"
  :title="$t('ai.pane.job.title')"
  :what="what"
  :note="note"
)
  ul.ai-job__facts
    li {{ scopeText }}
    li {{ $t('ai.pane.job.detail.' + p.detail) }}
  .ai-job__progress(v-if="job.status === 'running' || job.progress" data-part="progress")
    bm-progress(:value="progressValue" :label="$t('ai.pane.job.progress')")
    span(v-if="job.progress") {{ $t('ai.pane.job.running', job.progress) }}
  template(v-slot:actions)
    bm-button(
      v-if="canStart"
      icon="next"
      :label="$t('ai.pane.job.start')"
      :title="$t('ai.pane.job.start.tip')"
      :disabled="chat.busy"
      data-action="start-job"
      @click="start"
    )
    bm-button(
      v-if="canCancel"
      icon="cancel"
      :label="$t('ai.pane.job.cancel')"
      :title="$t('ai.pane.job.cancel.tip')"
      data-action="cancel-job"
      @click="chat.cancelJob(p.id)"
    )
</template>

<script>
import { formatCost, formatCount } from '../../lib/pane/format.js'
import AiCard from './AiCard.vue'

// A summarize_job estimate. Nothing runs until Start, which sends the chat
// action start_job with this proposal's id; the job's tool steps update the
// progress bar. Cancel drops the card, or stops the job while it runs.
export default {
  name: 'AiProposalJob',
  components: { AiCard },
  props: {
    item: { type: Object, required: true },
    chat: { type: Object, required: true },
    context: { type: Function, default: null }
  },
  computed: {
    p() {
      return this.item.proposal
    },
    job() {
      return this.chat.jobs[this.p.id] || { status: 'open', progress: null }
    },
    canStart() {
      return this.job.status === 'open' || this.job.status === 'stopped'
    },
    canCancel() {
      return this.job.status === 'open' || this.job.status === 'running' || this.job.status === 'stopped'
    },
    scopeText() {
      const folder = this.p.filter.folder || 'INBOX'
      if (this.p.scope === 'all' || folder === '*') return this.$t('ai.pane.job.scope.all')
      return this.$t(`ai.pane.job.scope.${this.p.scope}`, { folder })
    },
    what() {
      const tag = this.$t.tag
      const params = {
        messages: formatCount(this.p.messages, tag),
        batches: formatCount(this.p.batches, tag),
        model: this.p.model,
        tokens: formatCount(this.p.estPromptTokens, tag)
      }
      if (this.p.estCost === null) return this.$t('ai.pane.job.whatNoCost', params)
      return this.$t('ai.pane.job.what', { ...params, cost: formatCost(this.p.estCost, tag) })
    },
    progressValue() {
      const pr = this.job.progress
      if (!pr || !pr.total) return null
      return Math.round((pr.done / pr.total) * 100)
    },
    note() {
      const s = this.job.status
      if (s === 'done') return this.$t('ai.pane.job.done')
      if (s === 'cancelled') return this.$t('ai.pane.job.cancelled')
      if (s === 'stopped') return this.$t('ai.pane.job.stopped')
      if (s === 'expired') return this.$t('ai.pane.job.expired')
      return ''
    }
  },
  methods: {
    start() {
      this.chat.startJob(this.p.id, this.context ? this.context() : undefined)
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-job__facts
  display flex
  flex-wrap wrap
  gap 0 1rem
  margin 0
  padding 0
  list-style none
  font-size 0.875rem

.ai-job__progress
  display flex
  flex-direction column
  gap 0.25rem
  margin-top 0.5rem
  font-size 0.8125rem
  color var(--bm-muted)
</style>
