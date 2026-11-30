<template lang="pug">
bm-button.check-mail(
  icon="refresh"
  :label="narrow ? '' : $t('mail.folders.check')"
  :title="$t('mail.folders.refresh')"
  :busy="refreshing"
  @click="refresh"
)
</template>

<script>
import { folders } from '#layers/core/stores/folders.js'
import { sidebar } from '#layers/core/stores/sidebar.js'
import { reloadList } from '../../stores/list.js'

// Check all folders for new mail: the top bar button just right of the Show
// folders toggle (the sidebar entry's tools, plugins/mail-sidebar.js). It
// re-fetches every folder's counts and reloads the open list, if one is
// showing. A click on the open folder in the folder pane does the same for
// that folder.
// "Check" with the icon on a desktop, the icon alone on a phone (like the
// rest of the top bar). While it checks, a spinner of the icon's size takes
// the icon's place, so the button keeps its size and nothing after it moves.
export default {
  name: 'MailCheckMail',
  data() {
    return { refreshing: false }
  },
  computed: {
    narrow() {
      return sidebar.narrow
    }
  },
  methods: {
    async refresh() {
      if (this.refreshing) return
      this.refreshing = true
      try {
        await Promise.all([folders.load(), reloadList()])
      } catch (err) {
        this.$toast(this.$t('mail.folders.refreshFailed', { message: this.$t.error(err) }), { kind: 'error' })
      } finally {
        this.refreshing = false
      }
    }
  }
}
</script>
