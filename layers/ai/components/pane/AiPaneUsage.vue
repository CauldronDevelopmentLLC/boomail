<template lang="pug">
.ai-pane-usage
  bm-button(
    size="sm"
    :icon="open ? 'collapse' : 'expand'"
    :label="line"
    :title="$t('ai.pane.usage.tip')"
    :pressed="open"
    data-action="usage"
    @click="open = !open"
  )
  dl.ai-pane-usage__details(v-if="open" data-part="details")
    dt {{ $t('ai.pane.details.model') }}
    dd {{ item.model }}
    dt {{ $t('ai.pane.details.effort') }}
    dd {{ $t('ai.pane.effort.' + item.effort) }}
    dt {{ $t('ai.pane.details.tokens') }}
    dd {{ $t('ai.pane.details.tokensValue', { in: count(item.promptTokens), out: count(item.completionTokens) }) }}
    dt {{ $t('ai.pane.details.cost') }}
    dd {{ item.cost === null ? $t('ai.pane.details.costUnknown') : cost(item.cost) }}
    dt {{ $t('ai.pane.details.toolCalls') }}
    dd {{ count(item.toolCalls) }}
    dt {{ $t('ai.pane.details.refs') }}
    dd
      span(v-if="!item.refs.length") {{ $t('ai.pane.details.noRefs') }}
      ul.ai-pane-usage__refs(v-else)
        li(v-for="r in item.refs" :key="r")
          ai-citation(:cite="r" :chat="chat")
</template>

<script>
import { formatCost, formatCount } from '../../lib/pane/format.js'
import AiCitation from './AiCitation.vue'

// The usage line under an answer ("3,210 in · 412 out · $0.0005"). A click
// opens Details: the model, effort, tokens, cost, tool calls and the refs
// of the messages that went to the provider.
export default {
  name: 'AiPaneUsage',
  components: { AiCitation },
  props: {
    item: { type: Object, required: true },
    chat: { type: Object, required: true }
  },
  data() {
    return { open: false }
  },
  computed: {
    line() {
      const p = { in: this.count(this.item.promptTokens), out: this.count(this.item.completionTokens) }
      if (this.item.cost === null) return this.$t('ai.pane.usage.lineNoCost', p)
      return this.$t('ai.pane.usage.line', { ...p, cost: this.cost(this.item.cost) })
    }
  },
  methods: {
    count(n) {
      return formatCount(n, this.$t.tag)
    },
    cost(c) {
      return formatCost(c, this.$t.tag)
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-pane-usage
  font-size 0.8125rem
  color var(--bm-muted)

.ai-pane-usage__details
  display grid
  grid-template-columns minmax(0, auto) minmax(0, 1fr)
  gap 0.125rem 0.75rem
  margin 0.375rem 0 0
  dt
    color var(--bm-muted)
  dd
    margin 0
    color var(--bm-text)
    min-width 0

.ai-pane-usage__refs
  display flex
  flex-wrap wrap
  gap 0.25rem
  margin 0
  padding 0
  list-style none
</style>
