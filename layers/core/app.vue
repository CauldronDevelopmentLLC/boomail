<template lang="pug">
.bm-app
  nuxt-layout(:name="layout")
    nuxt-page
  core-toasts
</template>

<script>
import { PAGES } from '#shared/routes.js'

// Bare pages (no top bar, nav or sidebar): the login page and the print view. A page asks for
// this with definePageMeta({ layout: 'bare' }) (or layout: false). Pages in
// BARE_PAGES get it even before they declare it.
export const BARE_PAGES = Object.freeze(['login', 'print'])

export function layoutFor(route) {
  const meta = route?.meta || {}
  if (meta.layout === false || meta.layout === 'bare') return 'bare'
  if (BARE_PAGES.some(name => PAGES[name] && PAGES[name].path === route?.path)) return 'bare'
  return typeof meta.layout === 'string' && meta.layout ? meta.layout : 'default'
}

export default {
  computed: {
    layout() {
      return layoutFor(this.$route)
    }
  }
}
</script>

<style lang="stylus" scoped>
.bm-app
  display flex
  flex-direction column
  height 100vh
  height 100dvh // the visible height on phones (the address bar comes and goes)
  width 100%
  min-width 0
  max-width 100%
  background var(--bm-background)
  color var(--bm-text)

@media print
  .bm-app
    display block
    height auto
</style>
