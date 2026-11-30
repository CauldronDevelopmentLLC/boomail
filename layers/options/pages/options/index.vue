<template lang="pug">
.options-index
  bm-spinner(:label="$t('options.loading')")
</template>

<script>
import { href } from '#shared/routes.js'
import { FIRST_PANEL } from '../../panels.js'

// /options goes to the first panel.
export default {
  name: 'OptionsIndexPage',
  created() {
    const first = this.$registry.optionsPanels[0]?.id || FIRST_PANEL
    this.$router.replace(href('options', { panel: first }))
  }
}
</script>

<style lang="stylus" scoped>
.options-index
  padding 24px
</style>
