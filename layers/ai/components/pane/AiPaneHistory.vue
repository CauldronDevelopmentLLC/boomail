<template lang="pug">
section.ai-history(:aria-label="$t('ai.pane.history.list')" data-part="history")
  .ai-history__bar
    bm-input.ai-history__search(
      type="search"
      size="sm"
      icon="search"
      clearable
      hide-label
      :label="$t('ai.pane.history.search')"
      :placeholder="$t('ai.pane.history.search.placeholder')"
      :model-value="query"
      data-control="history-search"
      @update:model-value="onQuery"
      @enter="search"
    )
    bm-button(
      icon="delete"
      size="sm"
      :label="$t('ai.pane.history.deleteAll')"
      :title="$t('ai.pane.history.deleteAll.tip')"
      :disabled="!h.items.length || !!h.q || chat.busy"
      data-action="delete-all"
      @click="confirmAll = true"
    )
  p.ai-history__error(v-if="h.error" role="alert") {{ h.error }}
  .ai-history__loading(v-if="h.loading && !h.items.length")
    bm-spinner(size="sm" :label="$t('ai.pane.history.loading')")
  bm-empty-state(
    v-else-if="!h.items.length"
    icon="history"
    :title="$t(h.q ? 'ai.pane.history.noMatch' : 'ai.pane.history.empty')"
    :text="$t(h.q ? 'ai.pane.history.noMatchText' : 'ai.pane.history.emptyText')"
  )
  ol.ai-history__list(v-else :aria-busy="h.loading ? 'true' : 'false'")
    li.ai-history__item(
      v-for="c in h.items"
      :key="c.id"
      :data-chat="c.id"
      :data-current="c.id === chat.chatId ? 'true' : undefined"
    )
      .ai-history__text
        span.ai-history__title {{ titleOf(c) }}
        span.ai-history__meta
          span {{ when(c.updatedAt) }}
          span(v-if="c.id === chat.chatId") {{ $t('ai.pane.history.current') }}
        span.ai-history__snippet(v-if="c.snippet") {{ c.snippet }}
      .ai-history__actions
        bm-button(
          icon="next"
          size="sm"
          :title="$t('ai.pane.history.open.tip', { title: titleOf(c) })"
          :busy="h.opening === c.id"
          :disabled="chat.busy || (!!h.opening && h.opening !== c.id)"
          data-action="open-chat"
          @click="chat.open(c.id)"
        )
        bm-button(
          icon="delete"
          size="sm"
          :title="$t('ai.pane.history.delete.tip', { title: titleOf(c) })"
          :disabled="busy"
          data-action="delete-chat"
          @click="deleting = c"
        )

  bm-dialog(:open="!!deleting" :title="$t('ai.pane.history.deleteTitle')" icon="delete" size="sm" @close="deleting = null")
    p {{ $t('ai.pane.history.deleteText', { title: deleting ? titleOf(deleting) : '' }) }}
    template(#actions)
      bm-button(icon="cancel" :label="$t('ai.pane.history.cancel')" :disabled="busy" @click="deleting = null")
      bm-button(icon="delete" :label="$t('ai.pane.history.delete')" :busy="busy" data-action="confirm-delete" @click="removeOne")

  bm-dialog(:open="confirmAll" :title="$t('ai.pane.history.deleteAllTitle')" icon="delete" size="sm" @close="confirmAll = false")
    p {{ $t('ai.pane.history.deleteAllText', { n: h.items.length }) }}
    template(#actions)
      bm-button(icon="cancel" :label="$t('ai.pane.history.cancel')" :disabled="busy" @click="confirmAll = false")
      bm-button(icon="delete" :label="$t('ai.pane.history.deleteAll')" :busy="busy" data-action="confirm-delete-all" @click="removeAll")
</template>

<script>
import { formatChatDate } from '../../lib/pane/format.js'

// The saved chats (plan #ai-history): newest first, a full-text search
// (every word in the title or the chat), Open, Delete and Delete all. Typing
// searches after a short pause; Enter searches at once.
export const SEARCH_DELAY_MS = 250

export default {
  name: 'AiPaneHistory',
  props: {
    chat: { type: Object, required: true }
  },
  data() {
    return { query: this.chat.history.q, timer: null, deleting: null, confirmAll: false, busy: false }
  },
  computed: {
    h() {
      return this.chat.history
    }
  },
  beforeUnmount() {
    clearTimeout(this.timer)
  },
  methods: {
    titleOf(c) {
      return c.title || this.$t('ai.pane.history.untitled')
    },
    when(iso) {
      return formatChatDate(iso, this.$t.tag)
    },
    onQuery(v) {
      this.query = v
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.search(), SEARCH_DELAY_MS)
    },
    search() {
      clearTimeout(this.timer)
      this.chat.loadHistory(this.query)
    },
    async removeOne() {
      const c = this.deleting
      if (!c) return
      this.busy = true
      try {
        await this.chat.deleteChat(c.id)
        this.deleting = null
      } catch (err) {
        this.$toast(this.$t.error(err), { kind: 'error' })
      } finally {
        this.busy = false
      }
    },
    async removeAll() {
      this.busy = true
      try {
        await this.chat.deleteAllChats()
        this.confirmAll = false
      } catch (err) {
        this.$toast(this.$t.error(err), { kind: 'error' })
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-history
  display flex
  flex-direction column
  gap 0.5rem
  min-width 0

.ai-history__bar
  display flex
  gap 0.375rem
  align-items center

.ai-history__search
  flex 1 1 auto
  min-width 0

.ai-history__error
  margin 0
  color var(--bm-error)
  font-size 0.875rem

.ai-history__list
  display flex
  flex-direction column
  margin 0
  padding 0
  list-style none

.ai-history__item
  display flex
  align-items flex-start
  gap 0.5rem
  padding 0.5rem 0.25rem
  border-bottom 1px solid var(--bm-border)

.ai-history__item[data-current]
  background var(--bm-alt-row)

.ai-history__text
  display flex
  flex 1 1 auto
  flex-direction column
  gap 0.125rem
  min-width 0

.ai-history__title
  font-weight 600
  overflow-wrap anywhere

.ai-history__meta
  display flex
  gap 0.5rem
  font-size 0.75rem
  color var(--bm-muted)

.ai-history__snippet
  font-size 0.8125rem
  color var(--bm-muted)
  overflow-wrap anywhere

.ai-history__actions
  display flex
  flex 0 0 auto
  gap 0.25rem
</style>
