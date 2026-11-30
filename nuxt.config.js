// boomail: the app extends every layer and holds no feature code.
// Nuxt 4 also adds every directory in layers/ on its own, and that automatic
// list (reverse alphabetical) decides layer priority, not this extends list.
// So no two layers may ship a file with the same route, component or plugin
// name, and plugins that need core's plugins declare dependsOn (AGENTS.md).
// scripts/dropone.js builds without one feature layer.

import { fileURLToPath } from 'node:url'
import { defineNuxtConfig } from 'nuxt/config'

export const LAYERS = ['kit', 'core', 'themes', 'mail', 'compose', 'folders', 'search', 'filters', 'notify', 'options', 'password', 'ai']

// Set by scripts/dropone.js, which also builds from a copy without that directory.
const DROP = (process.env.BOOMAIL_DROP || '').split(',').filter(Boolean)

// BOOMAIL_BUILD_DIR=.nuxt-r1 -> 'nuxt-r1'; unset -> 'default'.
const BUILD_NAME = (process.env.BOOMAIL_BUILD_DIR || '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'default'
const WATCH_IGNORE = ['**/.nuxt-*/**', '**/test-results*/**', '**/.data/**', '**/playwright-report/**', '**/plan.html']

export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  ssr: false,
  extends: LAYERS.filter(name => !DROP.includes(name)).map(name => `./layers/${name}`),
  app: {
    baseURL: process.env.NUXT_APP_BASE_URL || '/boomail/',
    head: { title: 'BooMail' }
  },
  devtools: { enabled: false },
  // Each agent runs its own nuxt dev for Playwright; a separate build dir per
  // agent stops them overwriting each other's .nuxt (BOOMAIL_BUILD_DIR=.nuxt-r1).
  buildDir: process.env.BOOMAIL_BUILD_DIR || '.nuxt',
  telemetry: false,
  // Nitro inlines only the root server/ dir and route handlers. Without this,
  // layer server plugins load as external Node modules and lose Nitro's
  // auto-imports (defineNitroPlugin, useRuntimeConfig, core's helpers).
  nitro: {
    externals: {
      inline: [fileURLToPath(new URL('./layers/', import.meta.url))],
      // The ai layer loads pdfjs-dist only inside a worker thread (by resolved
      // path), so the tracer does not see it. Copy its legacy build into .output.
      traceInclude: ['pdfjs-dist/legacy/build/pdf.mjs', 'pdfjs-dist/legacy/build/pdf.worker.mjs'].map(p => fileURLToPath(import.meta.resolve(p)))
    },
    // core's useSession (shared/server-helpers.js) replaces h3's. A higher
    // priority makes unimport drop h3's quietly instead of warning each start.
    imports: { imports: [{ name: 'useSession', from: fileURLToPath(new URL('./layers/core/server/utils/helpers.js', import.meta.url)), priority: 10 }] }
  },
  // nuxt dev must not rebuild when other agents' build dirs, test output or
  // the plan change.
  ignore: WATCH_IGNORE,
  vite: {
    // One Vite cache per build dir, so parallel nuxt dev runs do not clash.
    cacheDir: `node_modules/.cache/vite-${BUILD_NAME}`,
    server: { watch: { ignored: WATCH_IGNORE } },
    // Found late on a cold start, which made the first page load a 504
    // "Outdated Optimize Dep" and a full reload.
    optimizeDeps: { include: ['@lucide/vue'] }
  },
  typescript: { typeCheck: false },
  runtimeConfig: {
    // fake: in-memory mail backends with fixture mail. real: Dovecot and Postfix.
    backend: process.env.BOOMAIL_BACKEND || 'fake'
  }
})
