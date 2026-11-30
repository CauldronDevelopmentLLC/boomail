<template lang="pug">
ai-card(
  kind="draft"
  icon="drafts"
  :title="title"
  :what="what"
  :note="item.note"
)
  dl.ai-draft__fields
    //- Outside compose a reply takes To, Cc and From from compose's own
    //- rules, so the card shows only what Open in compose will use.
    template(v-if="p.from && (inCompose || p.mode === 'new')")
      dt {{ $t('ai.pane.draft.from') }}
      dd {{ p.from }}
    template(v-if="showRecipients")
      dt {{ $t('ai.pane.draft.to') }}
      dd {{ p.to.join(', ') }}
      template(v-if="p.cc.length")
        dt {{ $t('ai.pane.draft.cc') }}
        dd {{ p.cc.join(', ') }}
    dt {{ $t('ai.pane.draft.subject') }}
    dd {{ p.subject }}
  pre.ai-draft__body {{ p.body }}
  template(v-slot:actions)
    template(v-if="inCompose")
      bm-button(
        icon="addRule"
        :label="$t('ai.pane.draft.insert')"
        :title="$t('ai.pane.draft.insert.tip')"
        :disabled="busy"
        data-action="insert"
        @click="insert"
      )
      bm-button(
        icon="rename"
        :label="$t('ai.pane.draft.replace')"
        :title="$t('ai.pane.draft.replace.tip')"
        :disabled="busy"
        data-action="replace"
        @click="replace"
      )
    bm-button(
      icon="compose"
      :label="$t('ai.pane.draft.open')"
      :title="$t('ai.pane.draft.open.tip')"
      :busy="busy"
      data-action="open-compose"
      @click="openInCompose"
    )
</template>

<script>
import { COMPOSE_MODE, parseRef } from '#shared/ai-tools.js'
import { href } from '#shared/routes.js'
import AiCard from './AiCard.vue'

// How long Open in compose waits for compose to load its message (ms;
// tests lower it).
export const COMPOSE_WAIT = { ms: 15000 }

// "Re: Re: Invoice" -> "Invoice", for the card's sentence.
const baseSubject = s => String(s || '').replace(/^\s*((re|aw|sv|fwd?|wg|tr)\s*:\s*)+/i, '').trim()

// A draft proposal. In compose (the editor serves insert and replace
// through the page context) Insert puts the body at the cursor and Replace
// sets To, Cc, Subject and the body.
// Open in compose opens a normal compose (user decision, option A): reply,
// reply-all or forward on the proposal's message, or a new message. Compose
// loads it with its own rules (To, Cc, From, quote, signature, the link to
// the original); then the pane puts the text at the top. A forward also
// gets the proposal's recipients, a new message its recipients, subject and
// From. Nothing is saved first and nothing is ever sent from here.
export default {
  name: 'AiProposalDraft',
  components: { AiCard },
  props: {
    item: { type: Object, required: true },
    chat: { type: Object, required: true }
  },
  data() {
    return { busy: false }
  },
  computed: {
    p() {
      return this.item.proposal
    },
    title() {
      return this.$t(`ai.pane.draft.${this.p.mode}`)
    },
    inCompose() {
      const pc = this.$pageContext
      return !!pc && (pc.view === 'compose' || !!pc.draft)
    },
    hasRecipients() {
      return this.p.to.length > 0 || this.p.cc.length > 0
    },
    showRecipients() {
      return this.inCompose || this.p.mode === 'new' || (this.p.mode === 'forward' && this.hasRecipients)
    },
    // Where Open in compose goes: { mode, folder?, uid?, url }, or null when
    // a reply or forward has no usable ref.
    target() {
      const p = this.p
      if (p.mode === 'new') return { mode: 'new', url: href('compose', { mode: 'new' }) }
      const src = parseRef(p.ref)
      if (!src) return null
      const mode = COMPOSE_MODE[p.mode]
      return { mode, folder: src.folder, uid: src.uid, url: href('compose', { mode, folder: src.folder, uid: src.uid }) }
    },
    what() {
      if (this.inCompose) return this.$t(this.p.from ? 'ai.pane.draft.whatComposeFrom' : 'ai.pane.draft.whatCompose')
      const subject = baseSubject(this.p.subject)
      if (this.p.mode === 'forward' && !this.hasRecipients) return this.$t('ai.pane.draft.whatOpen.forwardNoTo', { subject })
      return this.$t(`ai.pane.draft.whatOpen.${this.p.mode}`, { subject })
    }
  },
  methods: {
    note(text, state = 'open') {
      this.chat.setCard(this.p.id, { note: text, state })
    },
    async insert() {
      this.busy = true
      try {
        const ok = await this.$pageContext.insert(this.p.body)
        this.note(this.$t(ok ? 'ai.pane.draft.inserted' : 'ai.pane.draft.noEditor'))
      } catch (err) {
        this.note(this.$t('ai.pane.error', { message: this.$t.error(err) }))
      } finally {
        this.busy = false
      }
    },
    async replace() {
      this.busy = true
      try {
        const fields = { to: this.p.to.join(', '), cc: this.p.cc.join(', '), subject: this.p.subject, body: this.p.body }
        // Compose keeps From only when one of the user's entries owns it.
        if (this.p.from) fields.from = this.p.from
        const ok = await this.$pageContext.replace(fields)
        this.note(this.$t(ok ? 'ai.pane.draft.replaced' : 'ai.pane.draft.noEditor'))
      } catch (err) {
        this.note(this.$t('ai.pane.error', { message: this.$t.error(err) }))
      } finally {
        this.busy = false
      }
    },
    // The compose that serves is the one we opened: same mode and message.
    isOurCompose(t) {
      const d = this.$pageContext.draft
      if (!d || d.mode !== t.mode) return false
      if (t.mode === 'new') return !d.source
      return !!d.source && d.source.folder === t.folder && d.source.uid === t.uid
    },
    // Waits until the compose we opened serves: 'ok', 'wrong' (another
    // compose still serves at the end) or 'timeout'. Compose stays mounted on
    // a query change and reloads in its route watcher, so right after the
    // push the old compose may still serve for a moment: wait it out.
    async waitForCompose(t) {
      const pc = this.$pageContext
      const deadline = Date.now() + COMPOSE_WAIT.ms
      await this.$nextTick()
      if (!(await pc.whenServing(COMPOSE_WAIT.ms))) return 'timeout'
      if (this.isOurCompose(t)) return 'ok'
      const ours = await new Promise(resolve => {
        let stop = null
        const timer = setTimeout(() => { stop?.(); resolve(false) }, Math.max(0, deadline - Date.now()))
        stop = this.$watch(() => pc.serving && this.isOurCompose(t), v => {
          if (!v) return
          clearTimeout(timer)
          stop()
          resolve(true)
        })
      })
      if (ours) return 'ok'
      return pc.serving ? 'wrong' : 'timeout'
    },
    async openInCompose() {
      const t = this.target
      const pc = this.$pageContext
      if (!t || !pc) {
        this.note(this.$t('ai.pane.draft.openFailed'))
        return
      }
      this.busy = true
      this.note('')
      try {
        await this.$router.push(t.url)
        const status = await this.waitForCompose(t)
        if (status !== 'ok') {
          this.note(this.$t(status === 'wrong' ? 'ai.pane.draft.wrongCompose' : 'ai.pane.draft.openFailed'))
          return
        }
        const p = this.p
        if (t.mode === 'new') {
          const fields = { to: p.to.join(', '), cc: p.cc.join(', '), subject: p.subject }
          if (p.from) fields.from = p.from
          await pc.replace(fields)
        } else if (t.mode === 'forward' && this.hasRecipients) {
          await pc.replace({ to: p.to.join(', '), cc: p.cc.join(', ') })
        }
        if (!(await pc.insert(p.body, { at: 'top' }))) {
          this.note(this.$t('ai.pane.draft.openFailed'))
          return
        }
        this.note(this.$t('ai.pane.draft.opened'), 'done')
      } catch {
        this.note(this.$t('ai.pane.draft.openFailed'))
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-draft__fields
  display grid
  grid-template-columns minmax(0, auto) minmax(0, 1fr)
  gap 0.125rem 0.75rem
  margin 0 0 0.5rem
  font-size 0.875rem
  dt
    color var(--bm-muted)
  dd
    margin 0
    min-width 0

.ai-draft__body
  margin 0
  max-height 16rem
  overflow auto
  padding 0.5rem
  border-radius 0.25rem
  background var(--bm-alt-row)
  font-family inherit
  font-size 0.875rem
  white-space pre-wrap
  overflow-wrap anywhere
</style>
