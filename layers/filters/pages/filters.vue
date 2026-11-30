<template lang="pug">
.filters-redirect
</template>

<script>
import { href, OPTIONS_PANELS } from '#shared/routes.js'

// Filters live in Options now. Old links to /filters land there.
export default {
  name: 'FiltersRedirect',
  created() {
    this.$router.replace(href('options', { panel: OPTIONS_PANELS.filters }))
  }
}
</script>

<style lang="stylus" scoped>
.filters-redirect
  display none
</style>
