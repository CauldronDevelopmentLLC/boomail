<template lang="pug">
section.ai-usage
  .usage-head
    h3 {{ $t('ai.options.usageTitle') }}
    bm-button.refresh-usage(
      icon="refresh"
      size="sm"
      :title="$t('ai.options.refreshTip')"
      :busy="loading"
      @click="load"
    )
  p.intro {{ $t('ai.options.usageIntro') }}
  p.load-error(v-if="loadError" role="alert") {{ loadError }}
  template(v-else-if="summary")
    p.usage-empty(v-if="!summary.byModel.length") {{ $t('ai.options.usageEmpty', { month: month }) }}
    bm-table.usage-table(v-else)
      table
        caption {{ month }}
        thead
          tr
            th(scope="col") {{ $t('ai.options.colModel') }}
            th.num(scope="col") {{ $t('ai.options.turns') }}
            th.num(scope="col") {{ $t('ai.options.tokensIn') }}
            th.num(scope="col") {{ $t('ai.options.tokensOut') }}
            th.num(scope="col") {{ $t('ai.options.cost') }}
        tbody
          tr(v-for="m in summary.byModel" :key="m.model")
            td.model {{ m.model }}
            td.num {{ num(m.turns) }}
            td.num {{ num(m.promptTokens) }}
            td.num {{ num(m.completionTokens) }}
            td.num {{ usd(m.cost) }}
        tfoot
          tr.total
            th(scope="row") {{ $t('ai.options.total') }}
            td.num {{ num(summary.turns) }}
            td.num {{ num(summary.promptTokens) }}
            td.num {{ num(summary.completionTokens) }}
            td.num.total-cost {{ usd(summary.cost) }}
  bm-spinner(v-else size="sm" :label="$t('ai.options.loading')")
</template>

<script>
import { numberText, usdText, monthText } from '../../lib/options/format.js'

// Tokens and cost this month (UTC), per model, from GET /api/ai/usage.
export default {
  name: 'OptionsAiUsage',
  data() {
    return { loading: false, loadError: '', summary: null }
  },
  computed: {
    month() {
      return this.summary ? monthText(this.$t.tag, this.summary.month) : ''
    }
  },
  mounted() {
    this.load()
  },
  methods: {
    num(n) {
      return numberText(this.$t.tag, n)
    },
    usd(v) {
      return usdText(this.$t.tag, v)
    },
    async load() {
      if (this.loading) return
      this.loading = true
      this.loadError = ''
      try {
        this.summary = await this.$api.ai.usage({})
      } catch (err) {
        this.loadError = this.$t('ai.options.loadFailed', { message: this.$t.error(err) })
      } finally {
        this.loading = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-usage
  max-width 640px

.usage-head
  display flex
  align-items center
  gap 8px
  margin 24px 0 4px

h3
  margin 0
  font-size 1em

.intro, .usage-empty
  color var(--bm-muted)
  margin 0 0 8px

table
  width 100%
  border-collapse collapse

caption
  text-align start
  color var(--bm-muted)
  padding 0 0 4px

th, td
  text-align start

.num
  text-align end
  font-variant-numeric tabular-nums
  white-space nowrap

.model
  overflow-wrap anywhere

.total th, .total td
  font-weight 600

.load-error
  color var(--bm-error)
</style>
