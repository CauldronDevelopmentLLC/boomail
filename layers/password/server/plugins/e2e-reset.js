// Test only: a browser test run on a reused dev server starts with the
// fixture passwords again (core's POST /api/e2e/reset, dev and fake only).
import { setPasswordService } from '../lib/password.js'

export default defineNitroPlugin(app => {
  if (!import.meta.dev) return
  app.hooks.hook('boomail:e2e-reset', () => setPasswordService(null))
})
