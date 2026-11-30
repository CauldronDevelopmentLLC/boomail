<template lang="pug">
article.ai-card(:aria-label="title" :data-card="kind")
  h3.ai-card__title
    bm-icon(:name="icon")
    span {{ title }}
  .ai-card__content
    slot
  p.ai-card__what(v-if="what") {{ what }}
  .ai-card__actions(v-if="$slots.actions")
    slot(name="actions")
  p.ai-card__note(v-if="note" role="status") {{ note }}
</template>

<script>
// The frame of every proposal card: a title, the content, a sentence that
// says exactly what the buttons do, the buttons and the outcome.
export default {
  name: 'AiCard',
  props: {
    kind: { type: String, required: true },
    icon: { type: String, required: true },
    title: { type: String, required: true },
    what: { type: String, default: '' },
    note: { type: String, default: '' }
  }
}
</script>

<style lang="stylus" scoped>
.ai-card
  display flex
  flex-direction column
  gap 0.5rem
  min-width 0
  padding 0.625rem
  border 1px solid var(--bm-border)
  border-radius 0.5rem
  background var(--bm-surface)

.ai-card__title
  display flex
  align-items center
  gap 0.375rem
  margin 0
  font-size 0.9375rem
  font-weight 600

.ai-card__content
  min-width 0

.ai-card__what
  margin 0
  font-size 0.8125rem
  color var(--bm-muted)

.ai-card__actions
  display flex
  flex-wrap wrap
  gap 0.375rem

.ai-card__note
  margin 0
  font-size 0.875rem
</style>
