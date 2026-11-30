<template lang="pug">
.ai-pane-hint(data-part="hint")
  p.ai-pane-hint__title
    bm-icon(name="assistant")
    span {{ $t('ai.pane.hint.title') }}
  p {{ $t('ai.pane.hint.intro') }}
  ul.ai-pane-hint__examples
    li(v-for="key in examples" :key="key") {{ $t(key) }}
</template>

<script>
// The empty pane: a short hint with example questions for the open view.
// Text only, not buttons (plan #ai-rules: no per-task buttons).
const HINT_VIEWS = Object.freeze(['list', 'message', 'compose', 'search', 'other'])

export default {
  name: 'AiPaneHint',
  props: {
    view: { type: String, default: '' }
  },
  computed: {
    examples() {
      const v = HINT_VIEWS.includes(this.view) ? this.view : 'other'
      return [1, 2, 3].map(n => `ai.pane.hint.${v}.${n}`)
    }
  }
}
</script>

<style lang="stylus" scoped>
.ai-pane-hint
  color var(--bm-muted)
  font-size 0.9375rem
  p
    margin 0 0 0.5rem

.ai-pane-hint__title
  display flex
  align-items center
  gap 0.5rem
  color var(--bm-text)
  font-weight 600

.ai-pane-hint__examples
  margin 0
  padding-left 1.25rem
  li
    margin 0.25rem 0
    font-style italic
</style>
