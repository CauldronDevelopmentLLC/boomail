<template lang="pug">
.sample
  p.count {{ $t('test.count', { n: count }) }}
  bm-button(icon="refresh" label="Again" @click="count++")
</template>

<script>
export default {
  name: 'SampleWidget',
  data() {
    return { count: 0 }
  }
}
</script>

<style lang="stylus" scoped>
.sample
  color var(--bm-text)
</style>
