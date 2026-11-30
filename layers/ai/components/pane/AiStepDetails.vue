<template lang="pug">
.ai-step(data-part="step-details" :data-state="d && d.data ? d.data.state : undefined")
  .ai-step__loading(v-if="!d || d.status === 'loading'")
    bm-spinner(size="sm" :label="$t('ai.pane.step.loading')")
    span {{ $t('ai.pane.step.loading') }}
  p.ai-step__error(v-else-if="d.status === 'failed'" role="alert") {{ d.error }}
  template(v-else)
    p.ai-step__tool {{ $t('ai.pane.step.tool', { name: d.data.name }) }}
    h4.ai-step__label {{ $t('ai.pane.step.args') }}
    pre.ai-step__code(v-if="d.data.args" data-part="step-args" tabindex="0") {{ d.data.args }}
    p.ai-step__note(v-else) {{ $t('ai.pane.step.noArgs') }}
    h4.ai-step__label {{ $t(d.data.state === 'error' ? 'ai.pane.step.error' : 'ai.pane.step.result') }}
    p.ai-step__note(v-if="note") {{ note }}
    pre.ai-step__code(v-if="d.data.result" data-part="step-result" tabindex="0") {{ d.data.result }}
</template>

<script>
// A tool step's details under its line in the chat: the tool, the query
// (the arguments the agent called it with) and the result it got back, as
// the server keeps them (GET /api/ai/chat/:id/step/:step). Shown as plain
// text: mail in a result is never rendered.
export default {
  name: 'AiStepDetails',
  props: {
    item: { type: Object, required: true }
  },
  computed: {
    d() {
      return this.item.details || null
    },
    note() {
      const s = this.d?.data?.state
      return ['truncated', 'removed', 'missing'].includes(s) ? this.$t(`ai.pane.step.${s}`) : ''
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-step
  display flex
  flex-direction column
  gap 0.25rem
  margin 0.25rem 0 0.25rem 1.375rem
  padding 0.5rem
  border 1px solid var(--bm-border)
  border-radius 3px
  background var(--bm-surface)
  font-size 0.8125rem
  min-width 0

.ai-step__loading
  display flex
  align-items center
  gap 0.375rem
  color var(--bm-muted)

.ai-step__error
  margin 0
  color var(--bm-error)

.ai-step__tool, .ai-step__note
  margin 0
  color var(--bm-muted)

.ai-step__label
  margin 0.25rem 0 0
  font-size 0.75rem
  font-weight 600

.ai-step__code
  margin 0
  max-height 16rem
  overflow auto
  padding 0.375rem
  background var(--bm-background)
  border-radius 3px
  font-family ui-monospace, SFMono-Regular, Menlo, Consolas, monospace
  font-size 0.75rem
  white-space pre-wrap
  overflow-wrap anywhere
</style>
