// Vitest runs without .nuxt, so many agents can test at once:
//   npx vitest run layers/mail
// Component tests start with: // @vitest-environment happy-dom
// test/setup.js puts the Nitro auto-imports (h3 and core's server helpers)
// on globalThis, like Nitro does at build time.

import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const r = p => fileURLToPath(new URL(p, import.meta.url))
const LAYERS = ['kit', 'core', 'themes', 'mail', 'compose', 'folders', 'search', 'filters', 'notify', 'options', 'password', 'ai']

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      { find: /^#shared\//, replacement: r('./shared/') },
      { find: /^#test\//, replacement: r('./test/') },
      ...LAYERS.map(l => ({ find: new RegExp(`^#layers/${l}/`), replacement: r(`./layers/${l}/`) }))
    ]
  },
  test: {
    include: ['{shared,layers,tools,deploy,scripts,test}/**/*.test.js'],
    exclude: ['**/node_modules/**', '**/.nuxt/**', '**/.output/**', 'test/e2e/**'],
    setupFiles: [r('./test/setup.js')],
    environment: 'node',
    passWithNoTests: true,
    restoreMocks: true
  }
})
