// ESLint flat config. Enforces the module import rules from plan #spec-modules
// with the built-in no-restricted-imports, one rule set per directory:
//   feature layer -> kit, core, themes, shared (never another feature)
//   core and themes -> kit, shared (themes may also use core)
//   kit -> shared
//   shared -> nothing outside shared/
//   tools/migrate and deploy -> shared
// Packages: only layers/kit/icons.js imports lucide; only the server code of
// mail, compose and ai imports postal-mime; only
// layers/ai/server/lib/attachment-text.js imports pdfjs-dist (tests may use
// postal-mime and pdfjs-dist).
// eslint-plugin-vue reads only the <script> of .vue files. Pug templates are
// checked by scripts/check-controls.js.
//
// Safe to run per layer while other agents work: npx eslint layers/mail

import js from '@eslint/js'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import * as h3 from 'h3'

const FEATURES = ['mail', 'compose', 'folders', 'search', 'filters', 'notify', 'options', 'password', 'ai']
// Layers whose server code may parse incoming mail with postal-mime.
const POSTAL_LAYERS = ['mail', 'compose', 'ai']
const LAYERS = ['kit', 'core', 'themes', ...FEATURES]

// May import from (besides itself and shared/).
const ALLOWED = {
  kit: [],
  core: ['kit'],
  themes: ['kit', 'core'],
  ...Object.fromEntries(FEATURES.map(f => [f, ['kit', 'core', 'themes']]))
}

// Packages no file may use (user decisions and plan #spec-deps).
const BANNED_PACKAGES = ['zod', 'imapflow', 'nodemailer', 'dompurify', 'isomorphic-dompurify', 'pinia', '@nuxtjs/i18n', 'mailparser']
  .map(name => ({ name, message: 'Not on the boomail allowlist (plan #spec-deps).' }))

const LUCIDE = { regex: '^(@lucide/vue|lucide-vue-next)(/|$)', message: 'Only layers/kit/icons.js imports lucide. Use BmIcon or ACTION_ICONS.' }
const POSTAL = { regex: '^postal-mime(/|$)', message: 'postal-mime is used only in server code of the mail, compose and ai layers (incoming mail).' }
const PDFJS = { regex: '^pdfjs-dist(/|$)', message: 'Only layers/ai/server/lib/attachment-text.js imports pdfjs-dist (loaded lazily).' }
const PDFJS_FILE = 'layers/ai/server/lib/attachment-text.js'
// no-restricted-imports does not see import(), and pdfjs-dist is loaded lazily.
const PDFJS_LAZY = { selector: 'ImportExpression[source.value=/^pdfjs-dist/]', message: PDFJS.message }
const TEST_HELPERS = { regex: '^#test/|(^|/)test/(contract|setup)\\.js$', message: 'Test helpers are for test files only.' }
// The repo-root tools/, deploy/ and scripts/, not any directory named tools
// (layers/ai/server/lib/tools/ is app code). App files sit at least two
// levels below the root (layers/<layer>/...), so reaching the root takes ../../.
const OUTSIDE_APP = { regex: '^(\\.\\./){2,}(tools|deploy|scripts)/', message: 'App code does not import tools/, deploy/ or scripts/.' }

function layerPatterns(layer) {
  const forbidden = LAYERS.filter(l => l !== layer && !ALLOWED[layer].includes(l))
  const names = forbidden.join('|')
  const what = ALLOWED[layer].length ? ALLOWED[layer].join(', ') + ' and shared' : 'shared'
  const message = `Layer ${layer} may import only from ${what} (plan #spec-modules).`
  return [
    { regex: `^#layers/(${names})(/|$)`, message },
    { regex: `^(\\.\\./)+(layers/)?(${names})(/|$)`, message },
    { regex: `(^|/)layers/(${names})(/|$)`, message }
  ]
}

const rule = patterns => ['error', { paths: BANNED_PACKAGES, patterns }]

const vueRecommended = vue.configs['flat/recommended'].map(c => ({ ...c, files: ['**/*.vue'] }))

const serverGlobals = Object.fromEntries([
  ...Object.keys(h3),
  'defineApiRoute', 'useSession', 'useMailStore', 'useSubmitter', 'useSieve', 'usePrefs', 'useUploads', 'checkLogin', 'updateSessionPassword', 'noteSent',
  'defineStreamRoute', 'useAiStore', 'onSessionEnd', 'useAiSite',
  'useRuntimeConfig', 'useStorage', 'useNitroApp', 'defineNitroPlugin', 'defineCachedEventHandler', 'defineCachedFunction'
].map(k => [k, 'readonly']))

const clientGlobals = Object.fromEntries([
  'defineNuxtPlugin', 'defineNuxtRouteMiddleware', 'navigateTo', 'abortNavigation', 'useRuntimeConfig', 'useNuxtApp',
  'useRouter', 'useRoute', 'definePageMeta', 'useHead', 'defineAppConfig', 'useAppConfig'
].map(k => [k, 'readonly']))

export default [
  {
    ignores: ['node_modules/**', '.nuxt/**', '.nuxt-*/**', '.output/**', '.output-*/**', 'coverage/**', '.data/**',
      'test-results/**', 'playwright-report/**']
  },
  js.configs.recommended,
  ...vueRecommended,
  {
    files: ['**/*.js', '**/*.vue'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node }
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-restricted-imports': rule([LUCIDE, POSTAL, PDFJS, TEST_HELPERS]),
      'no-restricted-syntax': ['error', PDFJS_LAZY]
    }
  },
  {
    files: ['**/*.vue'],
    rules: {
      'vue/component-api-style': ['error', ['options']],
      'vue/multi-word-component-names': 'off',
      'vue/require-default-prop': 'off'
    }
  },
  {
    files: ['layers/**/*.{js,vue}'],
    ignores: ['layers/*/server/**'],
    languageOptions: { globals: { ...globals.browser, ...clientGlobals } }
  },
  {
    files: ['layers/*/server/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...serverGlobals } }
  },

  // Import rules per layer. Each block replaces the rule for its files.
  ...LAYERS.map(layer => ({
    files: [`layers/${layer}/**/*.{js,vue}`],
    rules: {
      'no-restricted-imports': rule([
        ...layerPatterns(layer),
        OUTSIDE_APP,
        ...(POSTAL_LAYERS.includes(layer) ? [] : [POSTAL]),
        ...(layer === 'kit' ? [] : [LUCIDE]),
        PDFJS,
        TEST_HELPERS
      ])
    }
  })),
  {
    files: ['layers/kit/**/*.{js,vue}'],
    ignores: ['layers/kit/icons.js'],
    rules: { 'no-restricted-imports': rule([...layerPatterns('kit'), OUTSIDE_APP, POSTAL, LUCIDE, PDFJS, TEST_HELPERS]) }
  },
  // postal-mime only in the server code of these layers.
  ...POSTAL_LAYERS.map(layer => ({
    files: [`layers/${layer}/**/*.{js,vue}`],
    ignores: [`layers/${layer}/server/**`],
    rules: { 'no-restricted-imports': rule([...layerPatterns(layer), OUTSIDE_APP, POSTAL, LUCIDE, PDFJS, TEST_HELPERS]) }
  })),
  // The one file that loads pdfjs-dist.
  {
    files: [PDFJS_FILE],
    rules: { 'no-restricted-imports': rule([...layerPatterns('ai'), OUTSIDE_APP, LUCIDE, TEST_HELPERS]), 'no-restricted-syntax': 'off' }
  },

  // shared/ imports nothing outside shared/, and no packages.
  {
    files: ['shared/*.js'],
    rules: {
      'no-restricted-imports': rule([
        { regex: '^(?!\\./)', message: 'shared/ imports only from shared/ (plan #spec-modules).' }
      ])
    }
  },
  {
    files: ['shared/*/**/*.js'],
    rules: {
      'no-restricted-imports': rule([
        { regex: '^(?!\\.\\.?/)|^\\.\\./\\.\\./', message: 'shared/ imports only from shared/ (plan #spec-modules).' }
      ])
    }
  },

  // tools/ and deploy/ use only shared/.
  {
    files: ['tools/**/*.js', 'deploy/**/*.js'],
    rules: {
      'no-restricted-imports': rule([
        { regex: '(^|/)layers/|^#layers/', message: 'tools/ and deploy/ use only shared/ (plan #spec-modules).' },
        LUCIDE,
        PDFJS
      ])
    }
  },

  // Tests may use test helpers, vitest, @vue/test-utils and postal-mime.
  // Tests in a layer still follow that layer's import rules.
  {
    files: ['**/*.test.js', 'test/**/*.js'],
    languageOptions: { globals: serverGlobals },
    rules: { 'no-restricted-imports': rule([LUCIDE]), 'no-restricted-syntax': 'off' }
  },
  ...LAYERS.map(layer => ({
    files: [`layers/${layer}/**/*.test.js`, `layers/${layer}/test/**/*.js`],
    rules: { 'no-restricted-imports': rule([...layerPatterns(layer), OUTSIDE_APP, ...(layer === 'kit' ? [] : [LUCIDE])]) }
  }))
]
