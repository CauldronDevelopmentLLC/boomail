<template lang="pug">
section.options-ai
  p.intro {{ $t('ai.options.intro') }}
  bm-spinner(v-if="loading" :label="$t('ai.options.loading')")
  p.load-error(v-else-if="loadError" role="alert") {{ loadError }}
  template(v-else)
    teleport(:to="'#' + actionsId" :disabled="!hasBar" defer)
      .ai-actions
        span.unsaved(v-if="dirty && !saving" role="status") {{ $t('ai.options.unsaved') }}
        bm-button.save(
          icon="save"
          :label="$t('ai.options.save')"
          :title="$t('ai.options.saveTip')"
          :busy="saving"
          :disabled="!dirty || tooLarge"
          @click="save"
        )
        bm-button.cancel(
          icon="cancel"
          :label="$t('ai.options.cancel')"
          :title="$t('ai.options.cancelTip')"
          :disabled="!dirty || saving"
          @click="reset"
        )

    .enable
      bm-checkbox.enabled(
        v-model="form.enabled"
        :label="$t('ai.options.enabled')"
        :hint="$t('ai.options.enabledHint')"
      )
      p.need-key(v-if="form.enabled && hasKey === false" role="status") {{ $t('ai.options.needKey') }}

    options-ai-key(@change="keyChanged")

    h3 {{ $t('ai.options.modelTitle') }}
    .model-settings
      p.models-error(v-if="modelsError" role="alert") {{ modelsError }}
      p.model-notice(v-if="noticeText" role="status") {{ noticeText }}
      p.model-needs-key(v-if="hasKey === false") {{ $t('ai.options.modelNeedsKey') }}
      bm-select.model(
        v-model="form.model"
        :label="$t('ai.options.model')"
        :hide-label="true"
        :options="modelOptions"
        :hint="modelInfo"
        :disabled="!models.length"
      )
      bm-select.effort(
        v-model="form.effort"
        :label="$t('ai.options.effort')"
        :options="effortOptions"
        :hint="effortHint"
      )
      bm-checkbox.auto-compact(
        v-model="form.autoCompact"
        :label="$t('ai.options.autoCompact')"
        :hint="$t('ai.options.autoCompactHint')"
      )

    h3 {{ $t('ai.options.instructions') }}
    bm-textarea.instructions(
      v-model="form.instructions"
      :label="$t('ai.options.instructions')"
      :hide-label="true"
      :rows="5"
      :hint="$t('ai.options.instructionsHint') + ' ' + sizeHint('instructions')"
      :error="errors.instructions || overText('instructions')"
    )

    h3 {{ $t('ai.options.memory') }}
    bm-textarea.memory(
      v-model="form.memory"
      :label="$t('ai.options.memory')"
      :hide-label="true"
      :rows="12"
      monospace
      :hint="$t('ai.options.memoryHint') + ' ' + sizeHint('memory')"
      :error="errors.memory || overText('memory')"
    )

    options-ai-memory-list
    options-ai-usage
</template>

<script>
import { OPTIONS_ACTIONS } from '#shared/registries.js'
import { MEMORY_SCOPES } from '#shared/ai-store.js'
import { EFFORTS } from '#shared/ai-site.js'
import { byteSize, sizeText, numberText, usdText } from '../../lib/options/format.js'
import OptionsAiKey from './AiKey.vue'
import OptionsAiMemoryList from './AiMemoryList.vue'
import OptionsAiUsage from './AiUsage.vue'

// The two memory files this panel edits, and their store scopes.
const FILES = Object.freeze({ instructions: 'instructions', memory: 'user' })
const PREFS = Object.freeze(['enabled', 'model', 'effort', 'autoCompact'])

// Options › AI: on/off, the key, model and effort, auto-compact, the
// instructions and memory files, the notes on people and domains, and this
// month's usage. The key and the notes save at once; everything else waits
// for Save in the options action bar. Saving on/off refreshes the session,
// so the assistant pane appears or goes away.
export default {
  name: 'OptionsAiPanel',
  components: { OptionsAiKey, OptionsAiMemoryList, OptionsAiUsage },
  data() {
    return {
      actionsId: OPTIONS_ACTIONS,
      hasBar: false,
      loading: true,
      loadError: '',
      saving: false,
      form: { enabled: false, model: '', effort: 'medium', autoCompact: true, instructions: '', memory: '' },
      saved: { enabled: false, model: '', effort: 'medium', autoCompact: true, instructions: '', memory: '' },
      errors: { instructions: '', memory: '' },
      models: [],
      efforts: [...EFFORTS],
      notice: null,
      modelsError: '',
      hasKey: null, // unknown until the key section loads
      keySeen: null
    }
  },
  computed: {
    dirty() {
      return Object.keys(this.form).some(k => this.form[k] !== this.saved[k])
    },
    tooLarge() {
      return !!(this.overText('instructions') || this.overText('memory'))
    },
    defaultModel() {
      return this.models.find(m => m.default) || this.models[0] || null
    },
    // The model chats will use: the pick when the key can use it, else the default.
    effectiveModel() {
      return this.models.find(m => m.id === this.form.model && m.available) || this.defaultModel
    },
    modelOptions() {
      const label = m => `${m.label} · ${m.name || m.id}`
      const opts = [{ value: '', label: this.$t('ai.options.modelDefault', { label: this.defaultModel ? label(this.defaultModel) : '' }) }]
      for (const m of this.models) if (m.available) opts.push({ value: m.id, label: label(m) })
      if (this.form.model && !opts.some(o => o.value === this.form.model)) {
        const m = this.models.find(x => x.id === this.form.model)
        opts.push({ value: this.form.model, label: this.$t('ai.options.modelNotOffered', { model: m ? label(m) : this.form.model }), disabled: true })
      }
      return opts
    },
    modelInfo() {
      const m = this.effectiveModel
      if (!m || !m.contextLength || m.priceIn === null || m.priceOut === null) return ''
      const tag = this.$t.tag
      return this.$t('ai.options.modelInfo', { context: numberText(tag, m.contextLength), priceIn: usdText(tag, m.priceIn), priceOut: usdText(tag, m.priceOut) })
    },
    effortOptions() {
      return this.efforts.map(value => ({ value, label: this.$t(`ai.options.effort_${value}`) }))
    },
    // Only when the provider told us about the model (its name is known).
    effortIgnored() {
      const m = this.effectiveModel
      return !!(m && m.name && !m.reasoning)
    },
    effortHint() {
      return this.effortIgnored ? this.$t('ai.options.effortIgnored') : this.$t('ai.options.effortHint')
    },
    // The notice is about the saved pick; it goes once the user picks again.
    noticeText() {
      if (!this.notice || this.form.model !== this.saved.model) return ''
      return this.$t(this.notice === 'model_gone' ? 'ai.options.modelGone' : 'ai.options.modelUnavailable')
    }
  },
  mounted() {
    this.hasBar = !!document.getElementById(OPTIONS_ACTIONS)
    this.load()
  },
  methods: {
    max(field) {
      return MEMORY_SCOPES[FILES[field]].max
    },
    sizeHint(field) {
      return this.$t('ai.options.size', { size: sizeText(this.$t, byteSize(this.form[field])), max: sizeText(this.$t, this.max(field)) })
    },
    overText(field) {
      return byteSize(this.form[field]) > this.max(field) ? this.$t('ai.options.tooLarge', { max: sizeText(this.$t, this.max(field)) }) : ''
    },
    async load() {
      this.loading = true
      this.loadError = ''
      try {
        const prefs = this.$prefs.get('ai')
        const [instructions, memory] = await Promise.all([
          this.$api.ai.getMemory({ scope: FILES.instructions }),
          this.$api.ai.getMemory({ scope: FILES.memory })
        ])
        const values = { ...Object.fromEntries(PREFS.map(k => [k, prefs[k]])), instructions: instructions.text, memory: memory.text }
        this.saved = { ...values }
        this.form = { ...values }
      } catch (err) {
        this.loadError = this.$t('ai.options.loadFailed', { message: this.$t.error(err) })
      } finally {
        this.loading = false
      }
      if (!this.loadError) this.loadModels()
    },
    async loadModels() {
      this.modelsError = ''
      try {
        const r = await this.$api.ai.models()
        this.models = r.models
        this.efforts = r.efforts
        this.notice = r.notice
        if (!this.efforts.includes(this.form.effort) && this.form.effort === this.saved.effort) this.form.effort = this.efforts.includes('medium') ? 'medium' : this.efforts[0]
      } catch (err) {
        this.modelsError = this.$t('ai.options.modelsFailed', { message: this.$t.error(err) })
      }
    },
    // From the key section: on load and after Save key or Remove. A new
    // key can change which models are available.
    keyChanged({ set, last4 }) {
      const seen = `${set}:${last4}`
      const before = this.keySeen
      this.keySeen = seen
      this.hasKey = set
      if (before !== null && before !== seen && !this.loading && !this.loadError) this.loadModels()
    },
    reset() {
      this.form = { ...this.saved }
      this.errors = { instructions: '', memory: '' }
    },
    async save() {
      if (this.saving || !this.dirty || this.tooLarge) return
      this.saving = true
      this.errors = { instructions: '', memory: '' }
      const form = { ...this.form }
      const was = this.saved.enabled
      let modelSaved = false
      try {
        if (PREFS.some(k => form[k] !== this.saved[k])) {
          modelSaved = form.model !== this.saved.model
          const next = { ...this.$prefs.get('ai'), ...Object.fromEntries(PREFS.map(k => [k, form[k]])) }
          await this.$prefs.set('ai', next)
          for (const k of PREFS) this.saved[k] = form[k]
        }
        for (const field of Object.keys(FILES)) {
          if (form[field] === this.saved[field]) continue
          try {
            const doc = await this.$api.ai.putMemory({ scope: FILES[field], text: form[field] })
            this.saved[field] = doc.text
          } catch (err) {
            if (err?.code === 'TOO_LARGE') this.errors[field] = this.$t('ai.options.tooLarge', { max: sizeText(this.$t, this.max(field)) })
            throw err
          }
        }
        this.$toast(this.$t('ai.options.saved'), { kind: 'success' })
      } catch (err) {
        this.$toast(this.$t('ai.options.saveFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        if (this.saved.enabled !== was) {
          try { await this.$session.refresh() } catch { /* the next page load shows it */ }
        }
        this.saving = false
      }
      // The notice is about the saved pick: ask again for the new one.
      if (modelSaved) this.loadModels()
    }
  }
}
</script>

<style lang="stylus" scoped>
.options-ai
  max-width 820px

.intro
  color var(--bm-muted)
  margin 0 0 12px
  max-width 640px

h3
  margin 24px 0 4px
  font-size 1em

.enable, .model-settings
  display flex
  flex-direction column
  gap 12px
  max-width 560px

.need-key, .model-needs-key
  margin 0
  color var(--bm-muted)

.model-notice
  margin 0
  color var(--bm-warning, var(--bm-error))

.load-error, .models-error
  margin 0
  color var(--bm-error)

.instructions, .memory
  max-width 640px

.ai-actions
  display flex
  align-items center
  gap 8px

.unsaved
  color var(--bm-muted)
  font-size 0.9em
  white-space nowrap
</style>
