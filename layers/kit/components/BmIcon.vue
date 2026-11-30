<template lang="pug">
span.bm-icon(
  :role="title ? 'img' : null"
  :aria-label="title || null"
  :aria-hidden="title ? null : 'true'"
  :title="title || null"
  :data-icon="name"
)
  component(v-if="component" :is="component" :size="size" aria-hidden="true" focusable="false")
</template>

<script>
import { iconComponent, isIconName } from '../icons.js'

export default {
  name: 'BmIcon',
  props: {
    name: { type: String, required: true, validator: isIconName },
    size: { type: Number, default: 16 },
    title: { type: String, default: '' }
  },
  computed: {
    component() { return iconComponent(this.name) }
  }
}
</script>

<style lang="stylus" scoped>
.bm-icon
  display inline-flex
  align-items center
  justify-content center
  flex none
  line-height 0
  color inherit
</style>
