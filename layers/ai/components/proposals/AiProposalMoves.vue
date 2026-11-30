<template lang="pug">
ai-card(
  kind="moves"
  icon="move"
  :title="$t('ai.pane.moves.title')"
  :what="$t('ai.pane.moves.what')"
  :note="item.note"
)
  ul.ai-moves
    li.ai-moves__row(v-for="(m, i) in p.moves" :key="m.ref" :data-ref="m.ref" :data-gone="rows[i].gone ? 'true' : undefined")
      bm-checkbox.ai-moves__check(
        :model-value="rows[i].checked"
        :label="m.subject || m.ref"
        :disabled="locked || rows[i].gone"
        @update:model-value="setRow(i, { checked: $event })"
      )
      .ai-moves__meta
        span {{ sender(m.from) }}
        span {{ day(m.date) }}
        span {{ m.folder }}
      .ai-moves__reason(v-if="m.reason") {{ m.reason }}
      .ai-moves__gone(v-if="rows[i].gone" role="status") {{ $t('ai.pane.moves.gone') }}
      bm-select.ai-moves__target(
        size="sm"
        small-text
        icon="move"
        hide-label
        :label="$t('ai.pane.moves.target')"
        :options="targetOptions(m)"
        :model-value="rows[i].target"
        :disabled="locked || !rows[i].checked || rows[i].gone"
        @update:model-value="setRow(i, { target: $event })"
      )
  p.ai-moves__count {{ $t('ai.pane.moves.checked', { n: checkedCount, total: p.moves.length }) }}
  template(v-slot:actions)
    bm-button(
      icon="move"
      :label="$t('ai.pane.moves.accept')"
      :title="$t('ai.pane.moves.accept.tip')"
      :disabled="locked || !checkedCount"
      :busy="item.state === 'busy'"
      data-action="accept"
      @click="accept"
    )
</template>

<script>
import { formatShortDate, senderName } from '../../lib/pane/format.js'
import AiCard from './AiCard.vue'

// A moves proposal: one row per message with its subject, sender, date, the
// reason, a folder select (the suggested target, which the user can change)
// and a checkbox. Accept sends one POST /api/messages/actions move per
// source and target folder, as if the user had moved them, then emits
// movesAccepted on the page context so the list reloads.
export default {
  name: 'AiProposalMoves',
  components: { AiCard },
  props: {
    item: { type: Object, required: true },
    chat: { type: Object, required: true }
  },
  data() {
    return { folders: [] }
  },
  computed: {
    p() {
      return this.item.proposal
    },
    rows() {
      return this.item.rows || this.p.moves.map(m => ({ checked: true, target: m.target }))
    },
    locked() {
      return this.item.state === 'busy' || this.item.state === 'done'
    },
    checkedCount() {
      return this.rows.filter(r => r.checked).length
    }
  },
  created() {
    if (!this.item.rows) this.chat.setCard(this.p.id, { rows: this.rows.map(r => ({ ...r })) })
    for (const m of this.p.moves) this.chat.noteRef(m.ref, m.from, m.date)
    this.loadFolders()
  },
  methods: {
    async loadFolders() {
      try {
        const tree = await this.$api.folders.list({})
        this.folders = tree.folders.filter(f => !f.noSelect).map(f => f.path)
      } catch {
        this.folders = []
      }
    },
    targetOptions(m) {
      const paths = [...new Set([...this.p.moves.map(x => x.target), ...this.folders])].filter(f => f !== m.folder)
      return paths.map(f => ({ value: f, label: f }))
    },
    setRow(i, patch) {
      const rows = this.rows.map((r, j) => (j === i ? { ...r, ...patch } : r))
      this.chat.setCard(this.p.id, { rows })
    },
    sender(from) {
      return senderName(from)
    },
    day(date) {
      return formatShortDate(date, this.$t.tag)
    },
    // The uidValidity of each source folder now. A row whose ref has another
    // one names a message that is gone (the folder was rebuilt): skip it.
    async folderValidity(folders) {
      const out = new Map()
      for (const folder of folders) {
        try {
          const page = await this.$api.mail.list({ folder, page: 1, size: 10 })
          out.set(folder, page.uidValidity)
        } catch (err) {
          out.set(folder, err)
        }
      }
      return out
    },
    async accept() {
      const picked = this.p.moves.map((m, i) => ({ m, i, r: this.rows[i] }))
        .filter(({ m, r }) => r.checked && r.target && r.target !== m.folder)
      if (!picked.length) return
      this.chat.setCard(this.p.id, { state: 'busy', note: '' })
      const validity = await this.folderValidity([...new Set(picked.map(x => x.m.folder))])
      const groups = new Map()
      const stale = []
      let failure = null
      for (const { m, i, r } of picked) {
        const v = validity.get(m.folder)
        if (v instanceof Error) {
          failure = v
          continue
        }
        if (v !== m.uidValidity) {
          stale.push(i)
          continue
        }
        const key = JSON.stringify([m.folder, r.target])
        if (!groups.has(key)) groups.set(key, { folder: m.folder, target: r.target, uids: [] })
        groups.get(key).uids.push(m.uid)
      }
      const moved = []
      for (const g of groups.values()) {
        try {
          await this.$api.mail.actions({ folder: g.folder, uids: g.uids, action: 'move', target: g.target })
          for (const uid of g.uids) moved.push({ folder: g.folder, uid, target: g.target })
        } catch (err) {
          failure = err
        }
      }
      if (moved.length) {
        try {
          this.$pageContext?.emit('movesAccepted', { moves: moved })
        } catch { /* the list reloads on its next visit */ }
      }
      // Moved and stale rows are unchecked; stale ones are marked gone.
      const done = new Set(moved.map(m => `${m.folder}\n${m.uid}`))
      const rows = this.rows.map((r, i) => {
        if (stale.includes(i)) return { ...r, checked: false, gone: true }
        return done.has(`${this.p.moves[i].folder}\n${this.p.moves[i].uid}`) ? { ...r, checked: false } : r
      })
      const notes = []
      if (moved.length) notes.push(this.$t('ai.pane.moves.done', { n: moved.length }))
      if (stale.length) notes.push(this.$t('ai.pane.moves.stale', { n: stale.length }))
      if (failure) notes.push(this.$t('ai.pane.moves.failed', { message: this.$t.error(failure) }))
      const note = notes.join(' ')
      const left = rows.some(r => r.checked)
      this.chat.setCard(this.p.id, { state: failure && left ? 'open' : 'done', rows, note })
      this.$toast(note, { kind: failure || stale.length ? 'error' : 'success' })
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-moves
  display flex
  flex-direction column
  gap 0.5rem
  margin 0
  padding 0
  list-style none

.ai-moves__row
  display flex
  flex-direction column
  gap 0.25rem
  min-width 0
  padding-bottom 0.5rem
  border-bottom 1px solid var(--bm-border)

.ai-moves__meta
  display flex
  flex-wrap wrap
  gap 0 0.5rem
  padding-left 1.75rem
  font-size 0.8125rem
  color var(--bm-muted)

.ai-moves__reason
  padding-left 1.75rem
  font-size 0.8125rem
  font-style italic

.ai-moves__gone
  padding-left 1.75rem
  font-size 0.8125rem
  color var(--bm-error)

.ai-moves__target
  min-width 0
  padding-left 1.75rem

.ai-moves__count
  margin 0.25rem 0 0
  font-size 0.8125rem
  color var(--bm-muted)
</style>
