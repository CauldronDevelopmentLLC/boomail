// this.$api. A 401 clears the stores and goes to /login (router.replace).
import { createApiClient } from '../lib/api-client.js'
import { configureSession, signedOut } from '../stores/session.js'
import { configurePrefs } from '../stores/prefs.js'
import { configureFolders } from '../stores/folders.js'
import { href } from '#shared/routes.js'

export default defineNuxtPlugin({
  name: 'core:api',
  setup(nuxtApp) {
    const router = nuxtApp.$router
    const login = href('login')
    const api = createApiClient({
      baseURL: nuxtApp.$config.app.baseURL,
      onUnauthorized: () => signedOut()
    })
    configureSession({
      api,
      toLogin: async () => {
        await nuxtApp.callHook('boomail:signout')
        if (router.currentRoute.value.path !== login) await router.replace(login)
      }
    })
    configurePrefs({ api })
    configureFolders({ api })
    return { provide: { api } }
  }
})
