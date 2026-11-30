<template lang="pug">
.toasts(aria-live="polite")
  bm-toast(
    v-for="item in $toast.items"
    :key="item.id"
    :message="item.message"
    :kind="item.kind"
    :timeout="item.timeout"
    :action-label="item.action ? item.action.label : ''"
    :action-icon="item.action ? item.action.icon : undefined"
    @close="$toast.close(item.id)"
    @action="$toast.run(item.id)"
  )
</template>

<script>
export default {}
</script>

<style lang="stylus" scoped>
.toasts
  position fixed
  right 1rem
  bottom 1rem
  display flex
  flex-direction column
  gap 0.5rem
  z-index 1000
</style>
