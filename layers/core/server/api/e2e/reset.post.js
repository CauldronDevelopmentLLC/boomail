// Test only: puts the fake mail world back to its fixtures, so a browser
// test run on a reused dev server (scripts/e2e-server.js) starts from the
// same mail as a fresh one. Other layers with in-memory fake state reset on
// the 'boomail:e2e-reset' Nitro hook. Answers 404 everywhere else: in a
// built release (import.meta.dev is false) and with the real backend.
import { getDefaultWorld } from '../../adapters/fake/world.js'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { resetCore } from '../../lib/core.js'
import { getConfig } from '../../lib/config.js'

export function resetAllowed(dev = import.meta.dev, backend = process.env.BOOMAIL_BACKEND) {
  return dev === true && backend === 'fake'
}

export default defineEventHandler(async () => {
  if (!resetAllowed()) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  // Sessions first: their pooled adapters hold the old users.
  await resetCore()
  getDefaultWorld().reset()
  // Saved prefs and filters of the test users, so a spec that changes them
  // (an Options test adding a default address) cannot affect the next run.
  // The dev server's data dir is the per-run folder in .data/, never
  // /var/lib/boomail (playwright.config.js sets BOOMAIL_DATA_DIR).
  const dir = getConfig().dataDir
  if (dir && path.resolve(dir).includes(`${path.sep}.data${path.sep}`)) {
    await rm(path.join(dir, 'users'), { recursive: true, force: true })
  }
  await useNitroApp().hooks.callHook('boomail:e2e-reset')
  return { ok: true }
})
