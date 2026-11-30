<template lang="pug">
section.ai-key
  h3 {{ $t('ai.options.keyTitle') }}
  p.intro {{ $t('ai.options.keyIntro') }}
  bm-spinner(v-if="loading" size="sm" :label="$t('ai.options.loading')")
  p.load-error(v-else-if="loadError" role="alert") {{ loadError }}
  template(v-else)
    .key-state(v-if="info.set")
      span.key-last4 {{ $t('ai.options.keySet', { last4: '…' + info.last4 }) }}
      span.key-date(v-if="info.updatedAt") {{ $t('ai.options.keySavedAt', { date: date(info.updatedAt) }) }}
      span.key-usage(v-if="usageText") {{ usageText }}
    p.key-none(v-else) {{ $t('ai.options.keyNone') }}

    .key-form(v-if="editing")
      bm-input.key-input(
        v-model="newKey"
        type="password"
        autocomplete="off"
        :label="$t('ai.options.keyLabel')"
        :hint="$t('ai.options.keyHint')"
        :error="keyError"
        :maxlength="500"
        @enter="save"
      )
      .key-buttons
        bm-button.save-key(
          icon="save"
          :label="$t('ai.options.saveKey')"
          :title="$t('ai.options.saveKeyTip')"
          :busy="busy === 'save'"
          :disabled="!newKey.trim() || (!!busy && busy !== 'save')"
          @click="save"
        )
        bm-button.cancel-key(
          v-if="info.set"
          icon="cancel"
          :label="$t('ai.options.cancel')"
          :disabled="!!busy"
          @click="stopReplace"
        )
    .key-buttons(v-else)
      bm-button.replace-key(
        icon="password"
        :label="$t('ai.options.replaceKey')"
        :title="$t('ai.options.replaceKeyTip')"
        :disabled="!!busy"
        @click="replacing = true"
      )
      bm-button.check-key(
        icon="refresh"
        :label="$t('ai.options.checkKey')"
        :title="$t('ai.options.checkKeyTip')"
        :busy="busy === 'check'"
        :disabled="!!busy && busy !== 'check'"
        @click="check"
      )
      bm-button.remove-key(
        icon="delete"
        :label="$t('ai.options.removeKey')"
        :title="$t('ai.options.removeKeyTip')"
        :disabled="!!busy"
        @click="confirming = true"
      )
    p.check-result(v-if="checkResult" role="status" :class="checkResult") {{ $t('ai.options.check_' + checkResult) }}

  bm-dialog(
    :open="confirming"
    :title="$t('ai.options.removeTitle')"
    icon="delete"
    size="sm"
    @close="confirming = false"
  )
    p.remove-text {{ $t('ai.options.removeText') }}
    template(#actions)
      bm-button.keep-key(icon="cancel" :label="$t('ai.options.cancel')" @click="confirming = false")
      bm-button.confirm-remove(icon="delete" :label="$t('ai.options.remove')" :busy="busy === 'remove'" @click="remove")
</template>

<script>
import { dateText, usdText } from '../../lib/options/format.js'

const NO_KEY = Object.freeze({ set: false, last4: null, updatedAt: null })

// The OpenRouter key: Replace, Check and Remove act at once (not with the
// panel's Save). The key goes to the server once, in PUT /api/ai/key, and
// never comes back: the browser sees only its last 4 characters.
export default {
  name: 'OptionsAiKey',
  emits: ['change'],
  data() {
    return {
      loading: true,
      loadError: '',
      info: { ...NO_KEY },
      replacing: false,
      newKey: '',
      keyError: '',
      busy: '', // 'save' | 'check' | 'remove'
      checkResult: '', // keyInfo.check: 'ok' | 'refused' | 'failed'
      confirming: false
    }
  },
  computed: {
    editing() {
      return !this.info.set || this.replacing
    },
    usageText() {
      const { usage, limit } = this.info
      if (usage === undefined || usage === null) return ''
      const tag = this.$t.tag
      return limit === null || limit === undefined
        ? this.$t('ai.options.keyUsageNoLimit', { usage: usdText(tag, usage) })
        : this.$t('ai.options.keyUsage', { usage: usdText(tag, usage), limit: usdText(tag, limit) })
    }
  },
  mounted() {
    this.load()
  },
  methods: {
    date(iso) {
      return dateText(this.$t.tag, iso)
    },
    apply(info) {
      this.info = info
      this.$emit('change', { set: info.set, last4: info.last4 })
    },
    async load() {
      this.loading = true
      this.loadError = ''
      try {
        this.apply(await this.$api.ai.getKey())
      } catch (err) {
        this.loadError = this.$t('ai.options.loadFailed', { message: this.$t.error(err) })
      } finally {
        this.loading = false
      }
    },
    stopReplace() {
      this.replacing = false
      this.newKey = ''
      this.keyError = ''
    },
    async save() {
      const key = this.newKey.trim()
      if (!key || this.busy) return
      this.busy = 'save'
      this.keyError = ''
      this.checkResult = ''
      try {
        const info = await this.$api.ai.putKey({ key })
        this.newKey = ''
        this.replacing = false
        this.apply(info)
        this.$toast(this.$t('ai.options.keySaved'), { kind: 'success' })
      } catch (err) {
        if (err?.code === 'AI_KEY_INVALID' || err?.field === 'key') this.keyError = this.$t('ai.options.keyInvalid')
        else this.$toast(this.$t('ai.options.keyFailedSave', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.busy = ''
      }
    },
    // GET /api/ai/key asks the provider and says what it answered in check.
    async check() {
      if (this.busy) return
      this.busy = 'check'
      this.checkResult = ''
      try {
        const info = await this.$api.ai.getKey()
        this.apply(info)
        this.checkResult = info.set ? info.check || 'failed' : ''
      } catch {
        this.checkResult = 'failed'
      } finally {
        this.busy = ''
      }
    },
    async remove() {
      if (this.busy && this.busy !== 'remove') return
      this.busy = 'remove'
      try {
        await this.$api.ai.removeKey()
        this.confirming = false
        this.checkResult = ''
        this.stopReplace()
        this.apply({ ...NO_KEY })
        this.$toast(this.$t('ai.options.keyRemoved'), { kind: 'success' })
      } catch (err) {
        this.$toast(this.$t.error(err), { kind: 'error' })
      } finally {
        this.busy = ''
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-key
  max-width 560px

h3
  margin 24px 0 4px
  font-size 1em

.intro
  color var(--bm-muted)
  margin 0 0 8px

.key-state
  display flex
  flex-wrap wrap
  align-items baseline
  gap 4px 12px
  margin 0 0 8px

.key-last4
  font-weight 600

.key-date, .key-usage, .key-none
  color var(--bm-muted)

.key-none
  margin 0 0 8px

.key-form
  display flex
  flex-direction column
  gap 8px

.key-buttons
  display flex
  flex-wrap wrap
  gap 8px

.check-result
  margin 8px 0 0
  &.failed, &.refused
    color var(--bm-error)

.load-error
  color var(--bm-error)

.remove-text
  margin 0
</style>
