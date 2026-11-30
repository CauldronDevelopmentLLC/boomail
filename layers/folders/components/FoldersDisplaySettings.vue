<template lang="pug">
.folders-display
  bm-select.unseen-notify(
    :model-value="prefs.unseenNotify"
    :label="$t('folders.unseenNotify')"
    :options="notifyOptions"
    size="sm"
    :disabled="busy"
    @update:model-value="save({ unseenNotify: $event })"
  )
  bm-select.unseen-type(
    :model-value="prefs.unseenType"
    :label="$t('folders.unseenType')"
    :options="typeOptions"
    size="sm"
    :disabled="busy || prefs.unseenNotify === 'none'"
    @update:model-value="save({ unseenType: $event })"
  )
</template>

<script>
import { savePrefs } from '../lib/prefs.js'

// Unseen counts in the folder list (prefs folders.unseenNotify and
// folders.unseenType). Saves on change.
export default {
  name: 'FoldersDisplaySettings',
  data() {
    return { busy: false }
  },
  computed: {
    prefs() {
      return this.$prefs.get('folders')
    },
    notifyOptions() {
      return [
        { value: 'none', label: this.$t('folders.unseenNone') },
        { value: 'inbox', label: this.$t('folders.unseenInbox') },
        { value: 'all', label: this.$t('folders.unseenAll') }
      ]
    },
    typeOptions() {
      return [
        { value: 'unseen', label: this.$t('folders.unseenOnly') },
        { value: 'both', label: this.$t('folders.unseenBoth') }
      ]
    }
  },
  methods: {
    async save(change) {
      this.busy = true
      try {
        await savePrefs(this.$prefs, 'folders', change)
      } catch {
        this.$toast(this.$t('folders.prefsFailed'), { kind: 'error' })
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.folders-display
  display grid
  grid-template-columns repeat(auto-fit, minmax(14rem, 1fr))
  gap 0.75rem
  max-width 40rem
</style>
