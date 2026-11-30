<template lang="pug">
.bm-empty-state
  bm-icon.bm-empty-state__icon(:name="icon" :size="40")
  p.bm-empty-state__title {{ title }}
  p.bm-empty-state__text(v-if="text") {{ text }}
  .bm-empty-state__actions(v-if="$slots.actions")
    slot(name="actions")
</template>

<script>
import { isIconName } from '../icons.js'
import BmIcon from './BmIcon.vue'

export default {
  name: 'BmEmptyState',
  components: { BmIcon },
  props: {
    icon: { type: String, required: true, validator: isIconName },
    title: { type: String, required: true },
    text: { type: String, default: '' }
  }
}
</script>

<style lang="stylus" scoped>
.bm-empty-state
  display flex
  flex-direction column
  align-items center
  justify-content center
  gap 0.4rem
  padding 2rem 1rem
  color var(--bm-muted)
  text-align center
.bm-empty-state__icon
  margin-bottom 0.4rem
.bm-empty-state__title
  margin 0
  color var(--bm-text)
  font-size 1.05rem
  font-weight 600
.bm-empty-state__text
  margin 0
  max-width 30rem
.bm-empty-state__actions
  display flex
  flex-wrap wrap
  justify-content center
  gap 0.5rem
  margin-top 0.6rem
</style>
