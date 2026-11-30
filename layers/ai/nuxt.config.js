// Layer "ai" (phase 4): the AI assistant. See README.md and plan.html #ai.
// The site file /etc/boomail/ai.json is read by core (shared/ai-site.js).
// Run-time env: BOOMAIL_AI_PROVIDER, BOOMAIL_AI_FAKE_SCRIPTS, BOOMAIL_AI_FAKE_SCRIPT,
// BOOMAIL_AI_OPENROUTER_URL.

import { defineNuxtConfig } from 'nuxt/config'

export default defineNuxtConfig({
  runtimeConfig: {
    ai: {
      // '' uses the provider in ai.json. 'fake' plays the scripted fake
      // provider (dev, e2e and tests); never set on a server.
      provider: process.env.BOOMAIL_AI_PROVIDER || '',
      // Fake provider scripts, and the one to play when the chat names none.
      fakeScripts: process.env.BOOMAIL_AI_FAKE_SCRIPTS || 'test/fixtures/ai/providers',
      fakeScript: process.env.BOOMAIL_AI_FAKE_SCRIPT || 'answer-with-citation',
      openrouterUrl: process.env.BOOMAIL_AI_OPENROUTER_URL || 'https://openrouter.ai/api/v1'
    }
  }
})
