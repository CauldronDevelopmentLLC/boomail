<template lang="pug">
a.ai-citation(
  v-if="state === 'ok' || state === 'unchecked'"
  role="link"
  tabindex="0"
  :href="state === 'ok' ? link : undefined"
  :title="title"
  :aria-label="title"
  :data-ref="cite"
  :data-state="state"
  @click.prevent="open"
  @keydown.enter.prevent="open"
)
  bm-icon(name="unseen" :size="14")
  span.ai-citation__text {{ text }}
span.ai-citation.ai-citation--muted(
  v-else
  :title="title"
  :aria-label="title"
  :data-ref="cite"
  :data-state="state"
)
  bm-icon(:name="state === 'gone' ? 'error' : 'warning'" :size="14")
  span.ai-citation__text {{ text }}
</template>

<script>
import { parseRef } from '#shared/ai-tools.js'
import { href } from '#shared/routes.js'
import { formatShortDate } from '../../lib/pane/format.js'

// A [[ref]] citation: a small chip with the sender and date that opens the
// message in the reader (the pane stays). States:
//   ok          the agent read it (done.refs) and the message is there with
//               the ref's uidValidity: a link
//   unchecked   verified, not looked up yet (or the lookup failed): a click
//               checks first, then opens
//   gone        not found, or the folder's uidValidity changed: muted, no link
//   pending     the turn still runs and done has not listed it yet: muted
//   unverified  the turn ended and done never listed it; it may come from
//               text in a message: muted, no link, no lookup
export default {
  name: 'AiCitation',
  props: {
    cite: { type: String, required: true },
    chat: { type: Object, required: true },
    // false while the answer's turn still runs
    settled: { type: Boolean, default: true }
  },
  computed: {
    parsed() {
      return parseRef(this.cite)
    },
    verified() {
      return !!this.parsed && this.chat.isVerified(this.cite)
    },
    target() {
      const r = this.parsed
      return r ? href('message', { folder: r.folder, uid: r.uid }) : null
    },
    link() {
      if (!this.target) return undefined
      return typeof this.$router?.resolve === 'function' ? this.$router.resolve(this.target).href : this.target
    },
    info() {
      return this.chat.refInfo[this.cite] || null
    },
    state() {
      if (!this.verified) return this.settled ? 'unverified' : 'pending'
      if (this.info?.status === 'gone') return 'gone'
      if (this.info?.status === 'ok') return 'ok'
      return 'unchecked'
    },
    date() {
      return this.info?.date ? formatShortDate(this.info.date, this.$t.tag) : ''
    },
    text() {
      if (this.state === 'unverified') return this.$t('ai.pane.cite.unverified')
      if (this.state === 'gone') return this.$t('ai.pane.cite.gone')
      const from = this.info?.from
      if (!from || this.state === 'pending') return this.$t('ai.pane.cite.unknown')
      return this.date ? `${from} · ${this.date}` : from
    },
    title() {
      if (this.state === 'unverified') return this.$t('ai.pane.cite.unverified.tip', { ref: this.cite })
      if (this.state === 'pending') return this.$t('ai.pane.cite.pending')
      if (this.state === 'gone') return this.$t('ai.pane.cite.gone.tip')
      if (!this.info?.from) return this.$t('ai.pane.cite.open')
      return this.$t('ai.pane.cite', { from: this.info.from, date: this.date })
    }
  },
  watch: {
    // Look up only refs the agent read, never ones it only wrote.
    verified: {
      immediate: true,
      handler(v) {
        if (v && !this.info) this.chat.loadRef(this.cite)
      }
    }
  },
  methods: {
    async open() {
      if (!this.verified || !this.target) return
      const info = this.state === 'ok' ? this.info : await this.chat.loadRef(this.cite, { force: true })
      if (info?.status === 'ok') this.$router.push(this.target)
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-citation
  display inline-flex
  align-items center
  gap 0.25rem
  max-width 100%
  padding 0 0.375rem
  border 1px solid var(--bm-border)
  border-radius 999px
  color var(--bm-link)
  font-size 0.8125rem
  line-height 1.5
  text-decoration none
  vertical-align baseline
  cursor pointer
  &:hover
    text-decoration underline
  &:focus-visible
    outline 2px solid var(--bm-focus)
    outline-offset 1px

.ai-citation--muted
  border-style dashed
  color var(--bm-muted)
  cursor default
  &:hover
    text-decoration none

.ai-citation__text
  min-width 0
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
</style>
