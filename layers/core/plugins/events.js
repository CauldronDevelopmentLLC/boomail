// this.$events. The stream runs while the user is signed in. Folder count
// events update the shared folder store. A session "expired" event, or a
// stream refused because the session is gone (after a restart), clears the
// stores and goes to /login.
import { reactive, watch } from 'vue'
import { createEventClient } from '../lib/events.js'
import { session, signedOut } from '../stores/session.js'
import { applyCounts } from '../stores/folders.js'

export default defineNuxtPlugin({
  name: 'core:events',
  dependsOn: ['core:api', 'core:session'],
  setup(nuxtApp) {
    const client = createEventClient({
      url: () => nuxtApp.$api.url('notify.events'),
      reactive,
      onExpired: () => signedOut(),
      // After a restart the stream is refused with 401; ask whether the
      // session is still there, so the tab goes to /login at once.
      checkSession: () => nuxtApp.$api.session.get({ noRedirect: true }).then(() => true, err => {
        if (err?.code === 'AUTH_REQUIRED') return false
        throw err
      })
    })
    client.state.on('folder', applyCounts)
    watch(() => session.loggedIn, on => (on ? client.start() : client.stop()), { immediate: true })
    return { provide: { events: client.state } }
  }
})
