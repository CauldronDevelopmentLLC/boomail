<template lang="pug">
.folders-redirect
  bm-spinner(:label="$t('folders.opening')")
</template>

<script>
import { href, OPTIONS_PANELS } from '#shared/routes.js'

// Old URL. Folders is a section of Options now.
export default {
  name: 'FoldersRedirectPage',
  created() {
    this.$router.replace(href('options', { panel: OPTIONS_PANELS.folders }))
  }
}
</script>

<style lang="stylus" scoped>
.folders-redirect
  padding 24px
</style>
