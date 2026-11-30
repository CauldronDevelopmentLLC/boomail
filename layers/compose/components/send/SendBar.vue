<template lang="pug">
.send-bar
  .send-error(v-if="error" role="alert")
    bm-icon(name="error")
    span.text {{ error }}
  .row
    //- bm-compact-on-phone: on a phone these buttons show their icons only.
    .buttons.bm-compact-on-phone
      bm-button.send(
        icon="send"
        :label="$t('compose.send')"
        :busy="sending"
        :disabled="!canSend"
        @click="send"
      )
      bm-button.save(
        icon="saveDraft"
        :label="$t('compose.saveDraft')"
        :busy="saving"
        :disabled="sending || !ready"
        @click="save"
      )
      bm-button.discard(
        icon="delete"
        :label="$t('compose.discard')"
        :disabled="sending"
        @click="confirming = true"
      )
      //- More buttons for this row (the compose page puts Add signature here).
      slot
    //- More on the same row, with their text on phones (the compose page
    //- puts Priority and the read receipt here).
    slot(name="end")
    span.size(v-if="showSize" :class="{ over }") {{ sizeText }}
    span.status(aria-live="polite") {{ statusText }}
  bm-dialog(
    :open="confirming"
    :title="$t('compose.discardTitle')"
    icon="delete"
    size="sm"
    @close="confirming = false"
  )
    p {{ $t('compose.discardText') }}
    template(#actions)
      bm-button.keep(icon="cancel" :label="$t('compose.keep')" @click="confirming = false")
      bm-button.confirm-discard(icon="delete" :label="$t('compose.discard')" @click="discard")
</template>

<script>
// Send, Save draft, Discard, the size budget and draft autosave.
//
// On the compose page it needs no props: it reads the page state from
// inject('compose') (draftId, message, attachments, uploading, maxBytes,
// ready, fromComplete, dirty) and writes send errors to compose.errors.
// After Send, Save draft (the button, not autosave) and Discard it goes back
// to the list the user came from (core's lib/return-to-list.js): the folder
// of the message answered or forwarded, or of the draft reopened from
// Drafts; else the last list the user was in; else INBOX. On an error it
// stays.
// Elsewhere, pass props:
//   send-bar(
//     :draft-id="draftId"
//     :message="message"          the draft fields from shared/api/compose.js
//     :attachments="attachments"  finished uploads [{ id, name, size, type }]
//     :uploading="n"              files still uploading; Send waits for them
//     :max-bytes="maxBytes"
//     :navigate="false"
//     @sent="messageId => ..."  @saved="..."  @discarded="..."  @error="err => ..."
//   )
//
// The draft saves every 30 s while something changes. Send deletes it.

import { createDraftSaver } from '../../stores/drafts.js'
import { MAX_BYTES, messageSize, formatSize } from '../../stores/drafts-size.js'
import { folders as folderTree } from '#layers/core/stores/folders.js'
import { backToList } from '#layers/core/lib/return-to-list.js'

const FIELDS = ['from', 'to', 'cc', 'bcc']

export default {
  name: 'SendBar',
  inject: { compose: { default: null } },
  props: {
    draftId: { type: String, default: '' },
    message: { type: Object, default: null },
    attachments: { type: Array, default: undefined },
    uploading: { type: Number, default: undefined },
    maxBytes: { type: Number, default: undefined },
    autosave: { type: Boolean, default: true },
    navigate: { type: Boolean, default: true },
    // The compose page shows the size budget next to the attachments instead.
    showSize: { type: Boolean, default: true }
  },
  emits: ['sent', 'saved', 'discarded', 'error'],
  data() {
    return { saver: null, sending: false, confirming: false, error: '' }
  },
  computed: {
    id() {
      return this.draftId || this.compose?.draftId || ''
    },
    msg() {
      return this.message || this.compose?.message || null
    },
    files() {
      return this.attachments ?? this.compose?.attachments ?? []
    },
    pendingUploads() {
      return this.uploading ?? this.compose?.uploading ?? 0
    },
    limit() {
      return this.maxBytes ?? this.compose?.maxBytes ?? MAX_BYTES
    },
    // The page has loaded and From is a whole address.
    ready() {
      if (!this.id || !this.msg || !this.msg.from) return false
      if (!this.compose || this.message) return true
      return this.compose.ready !== false && this.compose.fromComplete !== false
    },
    // The message this one answers, forwards or was reopened from. A draft
    // reopened from Drafts (compose?mode=draft&folder=&uid=) comes from the
    // URL when compose.init gave no source, so save, send and discard can
    // delete that original copy.
    source() {
      if (this.msg?.source) return this.msg.source
      const q = this.$route?.query || {}
      const uid = Number(q.uid)
      if (q.mode === 'draft' && q.folder && Number.isInteger(uid) && uid > 0) return { folder: String(q.folder), uid, mode: 'draft' }
      return null
    },
    payload() {
      return { ...this.msg, source: this.source, attachments: this.files.map(a => a.id) }
    },
    size() {
      return messageSize(this.msg?.body || '', this.files.map(a => a.size))
    },
    over() {
      return this.size > this.limit
    },
    saving() {
      return this.saver?.state.status === 'saving'
    },
    canSend() {
      return this.ready && !this.sending && !this.pendingUploads && !this.over
    },
    sizeText() {
      const size = formatSize(this.size), max = formatSize(this.limit)
      if (this.over) return this.$t('compose.sizeOver', { size, max })
      return this.$t('compose.sizeLeft', { size, max, left: formatSize(this.limit - this.size) })
    },
    statusText() {
      const st = this.saver?.state
      const n = this.pendingUploads
      if (n) return this.$t(n === 1 ? 'compose.uploading.one' : 'compose.uploading.other', { n })
      if (!st) return ''
      if (st.status === 'saving') return this.$t('compose.saving')
      if (st.status === 'error') return this.$t('compose.saveFailed')
      if (st.status === 'saved' && st.savedAt) return this.$t('compose.saved', { time: clock(st.savedAt) })
      return ''
    }
  },
  watch: {
    id: { handler: 'makeSaver', immediate: true },
    msg: { handler: 'changed', deep: true },
    files: { handler: 'changed', deep: true }
  },
  beforeUnmount() {
    this.saver?.stop()
  },
  methods: {
    makeSaver(id) {
      this.saver?.stop()
      this.saver = null
      if (!id) return
      this.saver = createDraftSaver({ api: this.$api, draftId: id, read: () => this.payload, ready: () => this.ready })
      if (this.autosave) this.saver.start()
    },
    changed() {
      // On the compose page, loading the message is not a change.
      if (this.compose && !this.message && !(this.compose.ready && this.compose.dirty)) return
      this.saver?.touch()
    },
    // After Send, Save draft and Discard: the list the user came from.
    toList() {
      if (!this.navigate || !this.$router) return
      backToList(this.$router, this.source?.folder || '')
    },
    async send() {
      if (!this.canSend) return
      this.sending = true
      this.error = ''
      try {
        const r = await this.$api.compose.send({ draftId: this.id, message: this.payload })
        this.saver?.stop()
        this.refreshFolders()
        this.$toast(this.$t('compose.sentToast'), { kind: 'success' })
        this.$emit('sent', r.messageId)
        this.toList()
      } catch (err) {
        const { text, field } = this.explain(err)
        this.error = text
        if (this.compose && FIELDS.includes(err?.field)) {
          this.compose.errors = { ...this.compose.errors, [err.field]: field || text }
        }
        this.$emit('error', err)
      } finally {
        this.sending = false
      }
    },
    // The alert text and the text under the field, by the API error code.
    // The server's own message is English; the client says it in the UI
    // language.
    explain(err) {
      const code = err?.code
      const from = this.msg?.from || ''
      const t = (alert, field, params) => ({ text: this.$t(`compose.sendError.${alert}`, params), field: field ? this.$t(`compose.fieldError.${field}`, params) : '' })
      // The refused address and the mail server's own reply (err.info).
      const address = err?.info?.address || ''
      const said = r => err?.info?.reply ? { text: `${r.text} ${this.$t('compose.sendError.serverSaid', { reply: err.info.reply })}`, field: r.field } : r
      if (code === 'SENDER_REFUSED') return said(t('sender', 'senderRefused', { from: address || from }))
      if (code === 'RECIPIENT_REFUSED') {
        return said(address ? t('recipientNamed', 'recipientRefusedNamed', { address }) : t('recipient', 'recipientRefused'))
      }
      if (code === 'TOO_LARGE') return t('tooLarge')
      if (code === 'RATE_LIMITED') return t('tooMany', 'tooMany')
      if (code === 'NOT_FOUND' && err.field === 'attachments') return t('attachmentGone')
      if (code === 'BAD_REQUEST' && err.field === 'from') return from ? t('notYours', 'notYours', { from }) : t('pickFrom', 'pickFrom')
      if (code === 'BAD_REQUEST' && ['to', 'cc', 'bcc'].includes(err.field)) {
        const none = !['to', 'cc', 'bcc'].some(f => String(this.msg?.[f] || '').trim())
        return none ? t('noRecipient', 'noRecipient') : t('badAddress', 'badAddress')
      }
      if (code) return t('reason', null, { reason: this.$t.error(err) })
      return { text: this.$t('compose.sendFailed'), field: '' }
    },
    async save() {
      if (!this.saver || !this.ready) return
      try {
        await this.saver.saveNow()
        this.refreshFolders()
        this.$toast(this.$t('compose.savedToast'), { kind: 'success' })
        this.$emit('saved')
        this.toList()
      } catch (err) {
        const text = err?.code === 'TOO_LARGE'
          ? this.$t('compose.saveError.tooLarge')
          : err?.code ? this.$t('compose.saveError.reason', { reason: this.$t.error(err) }) : this.$t('compose.saveFailed')
        this.$toast(text, { kind: 'error' })
      }
    },
    // Delete the saved draft for good (user decision: not to Trash), and the
    // draft this message was opened from.
    async deleteDraft() {
      if (!this.id) return
      const src = this.source
      const query = src && src.mode === 'draft' ? { folder: src.folder, uid: src.uid } : {}
      await this.$api.compose.discardDraft({ id: this.id }, query).catch(() => {})
    },
    // New Drafts and Sent counts for the folder tree; the mail list reloads a
    // folder whose counts changed.
    refreshFolders() {
      if (folderTree.loaded) folderTree.load().catch(() => {})
    },
    async discard() {
      this.confirming = false
      this.saver?.stop()
      // A save that is still running would leave a copy behind.
      await this.saver?.idle()
      for (const a of this.files) {
        await this.$api.compose.removeUpload({ id: a.id }).catch(() => {})
      }
      await this.deleteDraft()
      this.refreshFolders()
      this.$toast(this.$t('compose.discardedToast'), { kind: 'info' })
      this.$emit('discarded')
      this.toList()
    }
  }
}

// "10:51" in the browser's time zone.
function clock(iso) {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
</script>

<style lang="stylus" scoped>
.send-bar
  display flex
  flex-direction column
  gap 0.5rem
  color var(--bm-text)

.row, .buttons
  display flex
  flex-wrap wrap
  align-items center
  gap 0.5rem

.size, .status
  font-size 0.875em
  font-variant-numeric tabular-nums
  color var(--bm-muted)

// The draft status keeps one fixed slot at the end of the row, empty or not,
// so "Saving…" / "Saved 2:14 PM" never rewraps the row and the
// message box below never moves.
.status
  flex 0 0 7.5em
  margin-left auto
  overflow hidden
  white-space nowrap
  text-overflow ellipsis
  text-align right
  // An empty slot keeps its line height too: when the row wraps, the status
  // line must not grow when the text appears.
  min-height 1.5em
  line-height 1.5em

.size.over, .send-error
  color var(--bm-error)

.send-error
  display flex
  align-items flex-start
  gap 0.5rem
  padding 0.5rem 0.75rem
  border 1px solid var(--bm-error)
  border-radius 3px
</style>
