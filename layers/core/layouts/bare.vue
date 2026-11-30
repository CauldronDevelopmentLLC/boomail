<template lang="pug">
main.layout-bare
  slot
</template>

<script>
// No top bar and no nav: only the page. Used by the print view.
export default {}
</script>

<style lang="stylus" scoped>
.layout-bare
  flex 1
  min-height 0
  overflow auto
  background var(--bm-background)
  color var(--bm-text)

@media print
  .layout-bare
    overflow visible
</style>
