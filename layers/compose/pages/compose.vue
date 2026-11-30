<template lang="pug">
.compose-page
  header.compose-head
    h1 {{ heading }}
  .compose-state(v-if="loading")
    bm-spinner(:label="$t('compose.loading')")
  bm-empty-state(
    v-else-if="loadError"
    icon="error"
    :title="$t('compose.loadFailed')"
    :text="loadError"
  )
    template(#actions)
      bm-button(icon="refresh" :label="$t('compose.retry')" @click="load")
  form.compose-form(v-else novalidate @submit.prevent)
    //- Header fields: kit labels beside the fields, one label width for all.
    .compose-fields(:style="{ '--bm-label-width': labelWidth }")
      from-field(
        ref="from"
        :identities="state.identities"
        :model-value="fromValue"
        :index="state.identity"
        :error="fromError"
        :label-position="labelPosition"
        @update:model-value="onFrom"
        @update:index="onIdentity"
      )
      editor-headers(
        v-model:to="state.message.to"
        v-model:cc="state.message.cc"
        v-model:bcc="state.message.bcc"
        v-model:subject="state.message.subject"
        :errors="state.errors"
        :label-position="labelPosition"
      )
    //- One row: Send, Save draft, Discard, Add signature (icons only on
    //- phones), then Priority and the read receipt with their text.
    send-bar(:show-size="false")
      bm-button.add-signature(
        icon="addSignature"
        :label="$t('compose.addSignature')"
        :title="$t('compose.addSignatureTip')"
        @click="addSignature"
      )
      template(#end)
        editor-options(
          v-model:priority="state.message.priority"
          v-model:request-mdn="state.message.requestMdn"
        )
    editor-body(
      ref="body"
      :model-value="state.message.body"
      :notice="sigNotice"
      @update:model-value="onBody"
      @cursor="cursor = $event"
    )
    attachments-panel
</template>

<script>
// The compose page (plan #spec-compose, #mock-compose).
//
// It loads GET /api/compose/init for the mode in the URL, then keeps the
// message in this.state. The attachments panel and the send bar (track W2,
// components/attachments/Panel.vue and components/send/Bar.vue) read and
// write the same state with inject: ['compose']:
//   compose.draftId       id for PUT /api/drafts/:id and POST /api/send
//   compose.message       the draft (shared/api/compose.js draft); from is ""
//                         while a wildcard name part is empty
//   compose.attachments   [{ id, name, size, type }]; the page keeps
//                         message.attachments in step
//   compose.uploading     files still uploading (the attachments panel sets it)
//   compose.maxBytes      the encoded size limit
//   compose.ready         false until init has loaded
//   compose.fromComplete  false while From is not a full address
//   compose.errors        { to, cc, bcc, from }: set them from a send error
//   compose.dirty         true once the user changed something
//
// For the AI pane (shared/page-context.js), when core gives this.$pageContext:
// the page publishes { view: 'compose', draft } (debounced, cleared on leave)
// and serves insert(text) and replace(fields) while the message is loaded.
import { reactive } from 'vue'
import * as s from '#shared/schema.js'
import { PAGES } from '#shared/routes.js'
import { isWildcardEmail, identityMatches, wildcardNamePart } from '#layers/compose/utils/reply-from.js'
import { createSignatureState, trackEdit, changeSignature, insertSignature } from '#layers/compose/utils/signature.js'
import { PUBLISH_MS, toPageDraft, insertAt, identityFor } from '#layers/compose/utils/page-draft.js'

// The owner name of compose's part of the page context.
const OWNER = 'compose'

const MODES_WITH_QUOTE = new Set(['reply', 'reply-all', 'forward'])

function emptyState() {
  return {
    ready: false,
    mode: 'new',
    draftId: '',
    identities: [],
    identity: 0,
    message: {
      from: '', to: '', cc: '', bcc: '', subject: '', body: '', attachments: [],
      priority: 'normal', requestMdn: false, inReplyTo: null, references: [], source: null
    },
    attachments: [],
    uploading: 0,
    maxBytes: 40960000,
    errors: {},
    dirty: false,
    fromComplete: false
  }
}

export default {
  name: 'ComposePage',
  provide() {
    return { compose: this.state }
  },
  data() {
    return {
      state: reactive(emptyState()),
      loading: true,
      loadError: '',
      sig: null,
      sigAuto: false,
      sigNotice: '',
      narrow: false,
      // The body selection the user left on blur, or null.
      cursor: null
    }
  },
  computed: {
    // Labels beside the fields, or above them on a narrow screen.
    labelPosition() { return this.narrow ? 'top' : 'side' },
    // The label column fits the longest header label.
    labelWidth() {
      // In ch (one Latin digit wide); CJK characters are two ch wide.
      const wide = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/g
      const width = text => text.length + (text.match(wide) || []).length
      const n = Math.max(...['from', 'to', 'cc', 'bcc', 'subject'].map(k => width(this.$t(`compose.${k}`))))
      return `${n + 1}ch`
    },
    heading() { return this.$t(`compose.title.${this.state.mode}`) },
    current() { return this.state.identities[this.state.identity] || null },
    // What the From combobox shows: the address, or the wildcard value
    // ("*@jo.example.com") while its name part is empty, so the combobox
    // keeps that entry picked.
    fromValue() {
      const id = this.current
      const from = this.state.message.from
      if (!id) return ''
      if (isWildcardEmail(id.email)) return wildcardNamePart(id, from) ? from : id.email
      return id.email
    },
    // Only an error from send. While a wildcard's name part is empty, Send
    // stays off and no error shows as the user writes.
    fromError() {
      return this.state.errors.from || ''
    },
    // The draft fields for the page context, or null until loaded.
    pageDraft() {
      return this.state.ready ? toPageDraft(this.state) : null
    }
  },
  watch: {
    '$route.query': { handler() { if (this.$route?.path?.endsWith('/compose')) this.load() } },
    'state.message': { deep: true, handler() { if (this.state.ready) this.state.dirty = true } },
    'state.attachments': {
      deep: true,
      handler(list) { this.state.message.attachments = list.map(a => a.id) }
    },
    pageDraft() { this.schedulePublish() }
  },
  mounted() {
    this.publish()
    this.load()
    this.media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 600px)') : null
    if (this.media) {
      this.onMedia = e => { this.narrow = e.matches }
      this.narrow = this.media.matches
      this.media.addEventListener?.('change', this.onMedia)
    }
  },
  beforeUnmount() {
    this.media?.removeEventListener?.('change', this.onMedia)
    clearTimeout(this.publishTimer)
    this.unserve()
    try { this.$pageContext?.clear?.(OWNER) } catch { /* the pane is optional */ }
  },
  methods: {
    query() {
      const raw = {}
      for (const [k, v] of Object.entries(this.$route?.query || {})) raw[k] = Array.isArray(v) ? v[0] : v
      const r = s.check(PAGES.compose.query, raw)
      return r.ok ? r.value : null
    },
    async load() {
      this.unserve()
      this.cursor = null
      this.loading = true
      this.loadError = ''
      const q = this.query()
      if (!q) {
        this.loadError = this.$t('compose.badLink')
        this.loading = false
        return
      }
      try {
        const mode = q.mode || 'new'
        // The server fills in subject and body from the URL for mode new.
        const res = await this.$api.compose.init({ ...q, mode })
        const range = res.signature
        const next = emptyState()
        Object.assign(next, {
          mode,
          draftId: res.draftId,
          identities: res.identities,
          identity: res.identity,
          message: { ...next.message, ...res.message },
          attachments: res.attachments,
          maxBytes: res.maxBytes
        })
        const id = res.identities[res.identity]
        // A wildcard entry with no name part yet: From stays empty.
        if (id && isWildcardEmail(id.email) && !identityMatches(id, next.message.from)) next.message.from = ''
        next.fromComplete = !!next.message.from
        Object.assign(this.state, next)
        this.sigNotice = ''
        const sigPrefs = this.$prefs.get('signature')
        // The signature spot is tracked always, for the Add signature button.
        // A From change swaps the signature only when boomail put one in:
        // not in a reopened draft or with the automatic signature off, until
        // the user adds one with the button.
        this.sigAuto = mode !== 'draft' && mode !== 'edit-as-new' && sigPrefs.enabled !== false
        this.sig = createSignatureState({
          body: next.message.body,
          range,
          signature: id?.signature || '',
          prefs: sigPrefs,
          hasQuote: MODES_WITH_QUOTE.has(mode)
        })
        this.loading = false
        await this.$nextTick()
        this.state.ready = true
        await this.$nextTick()
        this.state.dirty = false
        this.publish()
        this.serve()
        if (id && isWildcardEmail(id.email) && !next.message.from) this.$refs.from?.focus?.()
        else this.$refs.body?.focusAt?.(0)
      } catch (err) {
        // A bad folder or uid in the URL: the link is broken.
        this.loadError = err?.code === 'BAD_REQUEST' ? this.$t('compose.badLink') : this.$t.error(err)
        this.loading = false
      }
    },
    // Page context. Each call is guarded: compose works without the pane.
    publish() {
      clearTimeout(this.publishTimer)
      this.publishTimer = null
      const pc = this.$pageContext
      if (!pc?.set) return
      try {
        pc.set(OWNER, { view: 'compose', draft: this.pageDraft })
      } catch (err) {
        console.warn('compose: page context not updated.', err)
      }
    },
    schedulePublish() {
      if (!this.$pageContext?.set) return
      clearTimeout(this.publishTimer)
      this.publishTimer = setTimeout(() => this.publish(), PUBLISH_MS)
    },
    serve() {
      this.unserve()
      const pc = this.$pageContext
      if (!pc?.serve) return
      // Only now: the message, From, signature and quote are in place, so
      // nothing later in load() overwrites what the pane inserts.
      this.offEditor = pc.serve({ insert: (text, opts) => this.aiInsert(text, opts), replace: fields => this.aiReplace(fields) })
    },
    unserve() {
      if (typeof this.offEditor === 'function') this.offEditor()
      this.offEditor = null
    },
    // insert(text, { at }): at 'cursor', at the body cursor (after a
    // selection), else before the signature; at 'top', first in the body
    // above the signature and the quote, then one blank line (the pane's
    // Open in compose). One change to the body; the draft becomes dirty and
    // the signature range moves with it. The cursor ends after the text.
    async aiInsert(text, { at = 'cursor' } = {}) {
      if (!this.state.ready) throw new Error('Compose is still loading.')
      const top = at === 'top'
      const live = top ? null : this.$refs.body?.selection?.() || null
      const sel = live || this.cursor
      const r = insertAt(this.state.message.body, text, { at: top ? 'top' : 'cursor', cursor: sel, sigStart: this.sig?.range?.start ?? null })
      this.state.dirty = true
      this.onBody(r.body)
      this.cursor = { start: r.end, end: r.end }
      if (live || top) {
        await this.$nextTick()
        this.$refs.body?.focusAt?.(r.end)
      }
    },
    // replace(fields): sets only the fields given (to, cc, subject, body, and
    // from when one of the user's entries owns it).
    async aiReplace(fields = {}) {
      if (!this.state.ready) throw new Error('Compose is still loading.')
      this.state.dirty = true
      if (typeof fields.from === 'string') {
        const pick = identityFor(this.state.identities, fields.from)
        if (pick) {
          this.onIdentity(pick.index)
          if (this.state.message.from !== pick.address) this.onFrom(pick.address)
        }
      }
      for (const k of ['to', 'cc', 'subject']) {
        if (typeof fields[k] === 'string') this.state.message[k] = fields[k]
      }
      if (typeof fields.body === 'string') {
        this.onBody(fields.body.replace(/\r\n?/g, '\n'))
        this.cursor = null
      }
    },
    onBody(text) {
      const old = this.state.message.body
      if (this.sig) trackEdit(this.sig, old, text)
      this.state.message.body = text
    },
    onFrom(address) {
      this.state.message.from = address
      this.state.fromComplete = !!address
      if (this.state.errors.from) this.state.errors = { ...this.state.errors, from: undefined }
    },
    onIdentity(index) {
      const id = this.state.identities[index]
      if (!id) return
      this.state.identity = index
      if (!isWildcardEmail(id.email)) this.onFrom(id.email)
      else if (!identityMatches(id, this.state.message.from)) this.onFrom('')
      if (!this.sig || (!this.sigAuto && !this.sig.chunk)) return
      const r = changeSignature(this.sig, this.state.message.body, id.signature || '')
      if (r.updated) {
        if (r.body !== this.state.message.body) this.cursor = null
        this.state.message.body = r.body
        this.sigNotice = ''
      } else {
        this.sigNotice = this.$t('compose.signatureNotUpdated')
      }
    },
    // The Add signature button: the From address's signature at the
    // signature spot, replacing the one boomail put there.
    addSignature() {
      const id = this.current
      if (!this.sig) {
        this.sig = createSignatureState({
          body: this.state.message.body, prefs: this.$prefs.get('signature'), hasQuote: MODES_WITH_QUOTE.has(this.state.mode)
        })
      }
      const r = insertSignature(this.sig, this.state.message.body, id?.signature || '')
      if (!r.added) {
        this.$toast(this.$t('compose.noSignature'), { kind: 'info' })
        return
      }
      this.cursor = null
      this.state.message.body = r.body
      this.sigNotice = ''
    }
  }
}
</script>

<style lang="stylus" scoped>
.compose-page
  display flex
  flex-direction column
  gap 8px
  max-width 960px
  margin 0 auto
  padding 16px
  color var(--bm-text)
  background var(--bm-background)
.compose-head h1
  margin 0
  font-size 1.2em
.compose-state
  display flex
  justify-content center
  padding 48px
.compose-form
  display flex
  flex-direction column
  gap 8px
.compose-fields
  display flex
  flex-direction column
  gap 4px
// Phones: the page uses the whole width; just enough edge that text does
// not touch the glass.
@media (max-width: 699.98px)
  .compose-page
    padding 4px
</style>
