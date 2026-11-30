<template lang="pug">
section.notify-options
  h3 {{ $t('notify.panel') }}
  bm-checkbox(
    :model-value="browser"
    :label="$t('notify.browser')"
    :hint="$t('notify.browserHint')"
    :disabled="saving || permission === 'unsupported'"
    @update:model-value="setBrowser"
  )
  p.status(:class="'is-' + permission" role="status") {{ $t('notify.' + permission) }}
  bm-button(
    v-if="permission === 'default'"
    icon="notifications"
    :label="$t('notify.allow')"
    :busy="asking"
    @click="allow"
  )
</template>

<script>
import { notifyStore, refreshPermission, requestPermission } from '../stores/notify.js'

export default {
  name: 'NotifyOptions',
  data() {
    return { saving: false, asking: false }
  },
  computed: {
    browser() {
      return this.$prefs.get('notify')?.browser !== false
    },
    permission() {
      return notifyStore.permission
    }
  },
  mounted() {
    refreshPermission()
  },
  methods: {
    async setBrowser(on) {
      this.saving = true
      try {
        await this.$prefs.set('notify', { ...this.$prefs.get('notify'), browser: on })
      } catch {
        this.$toast(this.$t('notify.saveFailed'), { kind: 'error' })
        return
      } finally {
        this.saving = false
      }
      // Turning it on is a click, so the browser lets us ask now.
      if (on && this.permission === 'default') await this.allow()
    },
    async allow() {
      this.asking = true
      try {
        await requestPermission()
      } finally {
        this.asking = false
      }
    }
  }
}
</script>

<style lang="stylus" scoped>
.notify-options
  display flex
  flex-direction column
  align-items flex-start
  gap 0.75rem
  color var(--bm-text)

.status
  margin 0

// Matches the section titles of the Messages panel.
h3
  margin 24px 0 0
  font-size 1em

.is-denied
  color var(--bm-error)
</style>
