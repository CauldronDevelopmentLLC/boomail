// End-to-end tests. Chromium only. Locally the app runs on the fake mail
// backends; on staging (milestone 2.2) set BOOMAIL_E2E_URL to the staging
// URL and no server is started.
//   npm run e2e:setup     COORDINATOR ONLY: downloads Chromium once
//   npm run e2e           runs test/e2e/ (starts nuxt dev; COORDINATOR ONLY)

import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.BOOMAIL_E2E_PORT || 3100)
const BASE = process.env.NUXT_APP_BASE_URL || '/boomail/'
const external = process.env.BOOMAIL_E2E_URL
// Parallel agent runs (BOOMAIL_BUILD_DIR=.nuxt-r1) each get their own results dir.
const TAG = (process.env.BOOMAIL_BUILD_DIR || '').replace(/^\.nuxt-?/, '')
const DATA = path.resolve(`.data/e2e-${TAG || 'main'}`)
// The AI assistant (phase 4) runs on the scripted fake provider, never a real
// model: the site file turns AI on, and a chat that starts with
// "[fake:<script>] " plays test/fixtures/ai/providers/<script>.json.
const AI_SITE = path.resolve('test/fixtures/ai/site.json')
const AI_SCRIPTS = path.resolve('test/fixtures/ai/providers')

export default defineConfig({
  testDir: 'test/e2e',
  globalSetup: './test/e2e/global-setup.js',
  testMatch: ['**/*.e2e.js', '**/*.spec.js'],
  outputDir: TAG ? `test-results-${TAG}` : 'test-results',
  fullyParallel: false,
  // One worker: specs share one mail store and one prefs file per user
  // (several sign in as jo or test@example.com), so files running at
  // the same time move each other's messages and overwrite each other's prefs.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: external || `http://127.0.0.1:${PORT}${BASE}`,
    trace: 'retain-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: external ? undefined : {
    command: `npx nuxt dev --host 127.0.0.1 --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}${BASE}`,
    // A server already on the port is used as is: start one with
    // `node scripts/e2e-server.js start` and it stays up between runs.
    reuseExistingServer: true,
    timeout: 180000,
    // Prefs and uploads go to a per-run folder in the repo, never /var/lib/boomail.
    env: {
      // fake unless set, so tools/localmail env can run the suite on real servers.
      BOOMAIL_BACKEND: process.env.BOOMAIL_BACKEND || 'fake',
      NUXT_APP_BASE_URL: BASE,
      // The dev server's Host is 127.0.0.1, so a bare user name needs this
      // domain (test/e2e/login.spec.js).
      NUXT_LOGIN_DOMAIN: process.env.NUXT_LOGIN_DOMAIN || 'example.com',
      BOOMAIL_DATA_DIR: DATA,
      BOOMAIL_UPLOAD_DIR: path.join(DATA, 'upload'),
      // AI on for the site; each user still turns it on in Options › AI
      // (test/e2e/assistant*.spec.js). The AI secret is made in the data dir
      // by the fake backend; never /etc/boomail/secret.
      BOOMAIL_AI_SITE_FILE: AI_SITE,
      NUXT_AI_SITE_FILE: AI_SITE,
      BOOMAIL_AI_SECRET_FILE: path.join(DATA, 'secret'),
      NUXT_AI_SECRET_FILE: path.join(DATA, 'secret'),
      BOOMAIL_AI_PROVIDER: 'fake',
      NUXT_AI_PROVIDER: 'fake',
      BOOMAIL_AI_FAKE_SCRIPTS: AI_SCRIPTS,
      NUXT_AI_FAKE_SCRIPTS: AI_SCRIPTS
    }
  }
})
