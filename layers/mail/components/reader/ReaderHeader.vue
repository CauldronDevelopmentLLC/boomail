<template lang="pug">
header.reader-header
  dl.fields(:aria-label="$t('mail.reader.headers')")
    dt {{ label('mail.reader.subject') }}
    dd.subject-row
      h2.subject {{ message.subject || $t('mail.reader.noSubject') }}
    template(v-for="row in rows" :key="row.key")
      dt {{ label(row.label) }}
      dd(:class="row.key")
        template(v-if="row.sender")
          span.own-time {{ row.value }}
          //- The sender's own time, when their zone differs from the user's.
          span.sender-time {{ $t('mail.reader.senderTime', { time: row.sender }) }}
        template(v-else) {{ row.value }}
    template(v-if="priority")
      dt {{ label('mail.reader.priority') }}
      dd.priority
        bm-icon(:name="priority.icon" :size="14")
        span {{ $t(priority.label) }}
    template(v-if="links.length")
      dt {{ label('mail.reader.list') }}
      dd.list
        template(v-for="(l, i) in links" :key="l.id")
          span.sep(v-if="i" aria-hidden="true") {{ ' | ' }}
          a.list-link(v-if="l.kind === 'link'" :href="l.url" :title="$t(l.tip)" target="_blank" rel="noopener noreferrer" :data-list="l.id") {{ $t(l.label) }}
          a.list-link(v-else :href="composeHref(l.compose)" :title="$t(l.tip)" :data-list="l.id" @click.prevent="$emit('compose', l.compose)") {{ $t(l.label) }}
</template>

<script>
import { href } from '#shared/routes.js'
import { addressesText, formatDate, senderDate, listActions } from '../../lib/reader/format.js'

// Subject, From, To, Cc, Date, priority and the Mailing List row. No Reply-To
// line (user decision). compose(query) asks for href('compose', query).
// As in SquirrelMail's read view: a shaded block (the list header color),
// bold labels with a colon, right-aligned in their own column.
export default {
  name: 'ReaderHeader',
  props: {
    message: { type: Object, required: true },
    display: { type: Object, default: () => ({}) }
  },
  emits: ['compose'],
  computed: {
    rows() {
      const m = this.message
      const rows = [{ key: 'from', label: 'mail.reader.from', value: addressesText(m.from) }]
      if (m.to.length) rows.push({ key: 'to', label: 'mail.reader.to', value: addressesText(m.to) })
      if (m.cc.length) rows.push({ key: 'cc', label: 'mail.reader.cc', value: addressesText(m.cc) })
      rows.push({
        key: 'date', label: 'mail.reader.date', value: formatDate(m.date, this.display, this.$t.tag),
        sender: senderDate(m.date, m.dateOffset ?? null, this.display, this.$t.tag)
      })
      return rows
    },
    priority() {
      if (this.message.priority === 'high') return { icon: 'priorityHigh', label: 'mail.reader.priorityHigh' }
      if (this.message.priority === 'low') return { icon: 'priorityLow', label: 'mail.reader.priorityLow' }
      return null
    },
    links() {
      return listActions(this.message.list, { folder: this.message.folder, uid: this.message.uid })
    }
  },
  methods: {
    // "From:"; a label that has its colon already keeps one.
    label(key) {
      const t = this.$t(key)
      return /[:：]$/.test(t) ? t : this.$t('mail.reader.fieldLabel', { label: t })
    },
    composeHref(query) {
      const path = href('compose', query)
      try {
        return this.$router?.resolve(path).href || path
      } catch {
        return path
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
// The gap sits after the user's time, so on a phone the sender's time
// wraps as one piece and lines up under it.
.own-time
  margin-right 1em

.sender-time
  display inline-block
  color var(--bm-muted)

.reader-header
  padding 8px 14px
  background var(--bm-list-header)
  border-bottom 1px solid var(--bm-border)
  color var(--bm-text)

// Labels right-aligned in a column at least 7em wide, values after them.
.fields
  display grid
  grid-template-columns minmax(max-content, 7em) minmax(0, 1fr)
  gap 3px 10px
  margin 0
  font-size 0.92em
  line-height 1.35

dt
  font-weight 700
  text-align right
  white-space nowrap

dd
  margin 0
  min-width 0
  overflow-wrap anywhere

.subject
  margin 0
  font-size 1.08em
  font-weight 600
  line-height inherit
  overflow-wrap anywhere

.priority
  display flex
  align-items center
  gap 4px

.list
  display flex
  flex-wrap wrap
  align-items center
  gap 0

.sep
  white-space pre
  color var(--bm-muted)

.list-link
  color var(--bm-link)

// Phones (core's NARROW_QUERY): a narrower label column.
@media (max-width: 699.98px)
  .reader-header
    padding 6px 8px
  .fields
    grid-template-columns max-content minmax(0, 1fr)
    gap 2px 6px
</style>
