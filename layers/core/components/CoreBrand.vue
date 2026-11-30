<template lang="pug">
//- The app's name with the ghost icon (or the install's logo): the top bar
//- and the login page use this, so the two cannot drift apart.
span.core-brand
  img.core-brand__logo(v-if="logo" :src="logo" alt="")
  bm-icon.core-brand__icon(v-else name="brand" :size="iconSize")
  span.core-brand__name {{ appName }}
</template>

<script>
export const DEFAULT_APP_NAME = 'BooMail'

// The name is set in Times New Roman at 1.3 times the surrounding text, so
// a larger parent (the login page) gives a larger brand in the same style.
export default {
  name: 'CoreBrand',
  props: {
    // The ghost icon's size in pixels.
    iconSize: { type: Number, default: 20 }
  },
  computed: {
    appName() { return this.$config?.public?.appName || DEFAULT_APP_NAME },
    logo() { return this.$config?.public?.logo || '' }
  }
}
</script>

<style lang="stylus" scoped>
.core-brand
  display inline-flex
  align-items center
  gap 0.5rem
  white-space nowrap

.core-brand__icon
  flex none

.core-brand__logo
  height 1.8em

.core-brand__name
  font-family 'Times New Roman', Times, serif
  font-weight 700
  font-size 1.5em
  // Line height 1 keeps the bar as tall as before; the serif's cap height
  // sits a little high in its box, so nudge it to the icon's centre.
  line-height 1
</style>
