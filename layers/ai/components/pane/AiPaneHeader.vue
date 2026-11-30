<template lang="pug">
header.ai-pane-header(:aria-label="$t('ai.pane.header')")
  .ai-pane-header__row
    .ai-pane-header__pickers(v-if="chat.models.length")
      bm-select.ai-pane-header__model(
        size="sm"
        hide-label
        small-text
        :label="$t('ai.pane.model')"
        :options="modelOptions"
        :model-value="chat.model"
        :disabled="chat.running"
        data-control="model"
        @update:model-value="chat.model = $event"
      )
      bm-select.ai-pane-header__effort(
        v-if="showEffort"
        size="sm"
        hide-label
        small-text
        :label="$t('ai.pane.effort')"
        :options="effortOptions"
        :model-value="chat.effort"
        :disabled="chat.running"
        data-control="effort"
        @update:model-value="chat.effort = $event"
      )
    .ai-pane-header__actions
      bm-button(
        icon="history"
        size="sm"
        :title="$t(chat.view === 'history' ? 'ai.pane.history.back' : 'ai.pane.history.tip')"
        :pressed="chat.view === 'history'"
        data-action="history"
        @click="chat.showHistory(chat.view !== 'history')"
      )
      bm-button(
        icon="newChat"
        size="sm"
        :title="$t('ai.pane.newChat.tip')"
        data-action="new-chat"
        @click="chat.newChat()"
      )
      bm-button(
        icon="close"
        size="sm"
        :title="$t('ai.pane.collapse.tip')"
        data-action="collapse"
        @click="$emit('collapse')"
      )
  h2.ai-pane-header__title(v-if="chat.title && chat.view === 'chat'" data-part="title" :title="chat.title") {{ chat.title }}
  .ai-pane-header__row(v-if="chat.view === 'chat'")
    bm-tooltip.ai-pane-header__tip(:text="contextTip" placement="bottom")
      .ai-pane-header__meter(tabindex="0" data-part="meter" :data-tone="tone")
        bm-progress.ai-pane-header__bar(:value="meterValue" :label="$t('ai.pane.context.label')" :tone="tone")
        span.ai-pane-header__percent {{ meterText }}
    bm-button(
      icon="compact"
      size="sm"
      :label="$t('ai.pane.compact')"
      :title="$t('ai.pane.compact.tip')"
      :disabled="chat.running || !chat.items.length"
      :busy="chat.compacting"
      data-action="compact"
      @click="chat.compact()"
    )
</template>

<script>
import { formatCount, formatPercent, WARN_AT } from '../../lib/pane/format.js'

// The pane header: this chat's model and effort, History, New chat and
// Collapse, the chat's title, then the context meter (warning color from
// WARN_AT percent) with Compact.

export default {
  name: 'AiPaneHeader',
  props: {
    chat: { type: Object, required: true }
  },
  emits: ['collapse'],
  computed: {
    modelOptions() {
      return this.chat.models.map(m => ({ value: m.id, label: m.label }))
    },
    showEffort() {
      const m = this.chat.modelInfo
      return this.chat.efforts.length > 0 && (!m || m.reasoning)
    },
    effortOptions() {
      return this.chat.efforts.map(e => ({ value: e, label: this.$t(`ai.pane.effort.${e}`) }))
    },
    percent() {
      return this.chat.context ? this.chat.context.percent : 0
    },
    meterValue() {
      return Math.max(0, Math.min(100, this.percent))
    },
    tone() {
      return this.percent >= WARN_AT ? 'warning' : 'normal'
    },
    meterText() {
      return this.$t('ai.pane.context.meter', { percent: formatPercent(this.percent, this.$t.tag) })
    },
    autoCompact() {
      try {
        return this.$prefs?.get('ai')?.autoCompact !== false
      } catch {
        return true
      }
    },
    contextTip() {
      const c = this.chat.context
      if (!c) return this.$t('ai.pane.context.empty')
      const params = { used: formatCount(c.used, this.$t.tag), limit: formatCount(c.limit, this.$t.tag) }
      return this.$t(this.autoCompact ? 'ai.pane.context.tipOn' : 'ai.pane.context.tipOff', params)
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-pane-header
  display flex
  flex-direction column
  gap 0.375rem
  padding 0.5rem 0.75rem
  border-bottom 1px solid var(--bm-border)

.ai-pane-header__row
  display flex
  flex-wrap wrap
  align-items center
  gap 0.375rem
  min-width 0

.ai-pane-header__pickers
  display flex
  flex 1 1 10rem
  flex-wrap wrap
  gap 0.375rem
  min-width 0

.ai-pane-header__model, .ai-pane-header__effort
  flex 1 1 6rem
  min-width 0

.ai-pane-header__actions
  display flex
  gap 0.25rem
  margin-left auto

.ai-pane-header__tip
  flex 1 1 8rem
  min-width 0

.ai-pane-header__title
  margin 0
  font-size 0.875rem
  font-weight 600
  white-space nowrap
  overflow hidden
  text-overflow ellipsis

.ai-pane-header__meter
  display flex
  align-items center
  gap 0.5rem
  min-width 0

.ai-pane-header__bar
  flex 1 1 auto
  min-width 3rem

.ai-pane-header__percent
  flex 0 0 auto
  font-size 0.8125rem
  color var(--bm-muted)
  white-space nowrap
</style>
