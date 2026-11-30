# boomail agent guide

boomail is a Vue 3 + Nuxt 4.3.1 webmail that replaces SquirrelMail. The plan in `plan.html` is the single source of truth. Read the parts your brief names by id (`#spec-modules`, `#spec-api`, ...).

Node 20.19 only. JavaScript only (ESM `.js`). No TypeScript, no type checker. Vue components use the Options API, Pug templates and Stylus styles.

## Working directly with the user

When the user asks you for a feature or fix (not as a track agent in a coordinated wave), unless they ask for something else:

1. Make the change.
2. Test only what you changed: the layer's unit tests, lint and checks, plus any e2e spec that covers it. Don't run extra test passes or take screenshots without a reason.
3. Commit it (`git commit -- <paths>`). Commit only your own files.
4. Build for release: `npm run release` (see `deploy/release.js`). Report the tarball it makes.

In that case, the "Do not commit" rule below doesn't apply.

## Rules

- Write only in the directories your track owns (below). You can read everything.
- Do not edit `shared/`, `package.json`, `package-lock.json`, `plan.html` or this file. Ask the coordinator in your report (`contractRequests`).
- Do not run `npm install`. Do not commit. The coordinator commits with `git commit -- <your dir>`.
- Use only kit widgets (`Bm*`) and kit icons. No raw `button`, `input`, `select`, `textarea` or `dialog` outside `layers/kit`. Every button has an icon.
- Do not import from another feature layer. Use `shared/` contracts, core plugins and stores, registries and adapters.
- Build and test on the fake backends (`BOOMAIL_BACKEND=fake`). Never contact a real mail server. Never run anything as root or install system packages.
- UI copy and docs: short, plain, active sentences.

## Commands

### Safe in parallel (any agent, on your own directory)

| Command | What it does |
| --- | --- |
| `npx vitest run layers/<layer>` | Unit and contract tests for one layer. No `.nuxt` needed. |
| `npx vitest run shared` / `npx vitest run tools/migrate` | Tests for one directory. |
| `npx eslint layers/<layer>` | Lint and import rules for one layer. |
| `node scripts/check-controls.js layers/<layer>` | Raw-control and button-icon check on Pug templates. |
| `node scripts/check-lang.js layers/<layer>` | No `.ts`, no `<script setup>`, Pug templates, Stylus styles, no composables. |

`npm run test:layer -- layers/<layer>` is the same as the first line.

### Coordinator only

These write shared files (`node_modules`, `.nuxt`, `.output`) or check everyone's work at once.

| Command | What it does |
| --- | --- |
| `npm install` | Install packages. Only the coordinator edits `package.json`. |
| `npx nuxt prepare`, `npm run nuxt:prepare` | Writes `.nuxt/`. |
| `npm run dev`, `npm run build` | `nuxt dev` and `nuxt build`. |
| `npm run lint` | ESLint on the whole repo. |
| `npm test` | Every test. |
| `npm run ci` | `check:deps`, `check:lang`, `check:controls`, `lint` and `test` on the whole repo. |
| `npm run dropone` | Builds the app once per feature layer with that layer removed. Every build must pass. |
| `npm run e2e:setup` | Downloads Chromium for Playwright (once). |
| `npm run e2e` | Playwright tests in `test/e2e/` against `nuxt dev` on the fake backends. |
| `git commit -- <paths>` | Commits one track's work. |

## Ownership

Each track owns its directories. No two agents write the same file.

| Track | Owns |
| --- | --- |
| A Coordinator | `shared/`, repo root files, `scripts/`, `test/` (incl. `test/fixtures/**`), `plan.html`, `AGENTS.md`. In wave 1 also `layers/core/server/adapters/fake/**`. |
| K Kit | `layers/kit/**` |
| C Core | `layers/core/**`, except the paths owned by A and I |
| I Protocols | `layers/core/server/protocols/**` and `layers/core/server/adapters/real/**` |
| T Themes | `layers/themes/**` |
| M Migrate | `tools/migrate/**` |
| D Deploy | `deploy/**` |
| R Read | `layers/mail/**` |
| W Write | `layers/compose/**` |
| F Folders | `layers/folders/**` |
| S Search | `layers/search/**` |
| L Filters | `layers/filters/**` |
| N Notify | `layers/notify/**` |
| O Options | `layers/options/**` |
| P Password | `layers/password/**` |
| B Assistant (phase 4, `plan.html#ai`) | `layers/ai/**`, split across five agents: B1 loop and provider (`server/lib/agent/**`, `server/lib/providers/**`, `server/lib/tools/index.js`, `server/prompt/**`, `server/api/ai/chat*`, `server/api/ai/compact.post.js`); B2 mail tools (`server/lib/envelope/**`, `server/lib/tools/mail/**`); B3 act tools (`server/lib/tools/act/**`, `server/lib/attachment-text.js`); B4 pane (`components/pane/**`, `components/proposals/**`, `stores/chat.js`, `plugins/ai-pane.js`, `lib/pane/**`); B5 options (`components/options/**`, `server/api/ai/{key,models,memory,usage}*`, `plugins/ai-options.js`, `lib/options/**`). A owns `layers/ai/README.md` and `nuxt.config.js`. |

## Layout

```
nuxt.config.js       extends every layer; ssr: false; baseURL from NUXT_APP_BASE_URL (default /boomail/)
shared/              contracts; imports nothing outside shared/
  schema.js            the schema checker: string, number, boolean, enum, array, object, optional, nullable, union, email
  errors.js            error codes, HTTP status, BoomailError
  api/<feature>.js     request and response schemas for every endpoint; api/index.js lists them
  prefs/<section>.js   one prefs section each; prefs/index.js is the whole document
  events.js            SSE event schemas
  routes.js            page URLs and href()
  adapters.js          MailStore, Submitter, SieveStore method lists and the shared adapter test suites
  registries.js        nav items, options panels, message actions, sidebar, list tools, views, aside (the right-hand pane)
  ai-tools.js          phase 4: the AI agent's tools (names, descriptions, argument and result schemas), refs, envelope, proposals, run(ctx, args)
  ai-provider.js       phase 4: the Provider interface, its chunks, the fake provider script format
  ai-site.js           phase 4: the /etc/boomail/ai.json schema and defaults
  ai-store.js          phase 4: useAiStore (key, memory files, usage.jsonl) and its scopes and caps
  page-context.js      phase 4: this.$pageContext (view, folder, selection, message, draft, insert, replace, movesAccepted)
  theme-tokens.js      theme token names and the theme file schema
  kit-api.js           every kit widget: props, events, slots; ACTION_ICONS
  plugins.js           this.$api, $session, $prefs, $events, $registry, $t, $toast, and test stubs
  server-helpers.js    defineApiRoute, defineStreamRoute, useSession, useMailStore, useSubmitter, useSieve, usePrefs, useUploads, useAiStore, onSessionEnd, createToolContext, and test stubs
layers/<layer>/      nuxt.config.js, README.md, and: pages/ components/ plugins/ stores/ server/api/ server/utils/ server/lib/ test/
                     server/utils/ exports become Nitro globals in every layer; keep them few and uniquely named. Put the rest in server/lib/ and import it.
layers/ai/           phase 4 (track B): AI assistant; see plan.html #ai and layers/ai/README.md.
scripts/             check-controls.js, check-lang.js, check-deps.js, dropone.js
test/                setup.js (Vitest), contract.js (contract helper), fixtures/, e2e/ (Playwright)
tools/migrate/       SquirrelMail importer (track M)
deploy/              systemd, Apache, Postfix, Dovecot, boomail-passwd (track D)
```

## Imports

- Import shared contracts with `#shared/...`, for example `import { list } from '#shared/api/mail.js'`.
- Import from kit, core or themes with `#layers/<layer>/...`, for example `#layers/core/stores/mail.js`.
- Lint enforces the rules: a feature imports only kit, core, themes and shared. Core imports kit and shared. Themes imports kit, core and shared. Kit imports shared. Shared imports only shared.
- Only `layers/kit/icons.js` imports `@lucide/vue`. Only `layers/mail/server/**` and `layers/compose/server/**` import `postal-mime` (incoming mail; tests may too). Phase 4 adds `layers/ai/server/**` for `postal-mime`, and only `layers/ai/server/lib/attachment-text.js` imports `pdfjs-dist`.
- Keep packages to a minimum. A new package needs a row in plan.html `#spec-deps` and the coordinator's approval. Phase 4 adds only `pdfjs-dist`; OpenRouter calls use `fetch`, chat Markdown and DOCX text are our own code, and HTML to text is core's `html-to-text.js` (moved from compose).
- Vue: import what you use from `vue` (`reactive`, `computed`). Do not rely on auto-imports in client code.
- Server routes use Nitro auto-imports: h3 (`getQuery`, `readBody`, `createError`, ...) and core's helpers (`defineApiRoute`, `defineStreamRoute`, `useSession`, `useMailStore`, `useSubmitter`, `useSieve`, `usePrefs`, `useUploads`, `useAiStore`, `onSessionEnd`).

## Server routes

Write each route with `defineApiRoute` and its endpoint from `shared/api`. The file name comes from `routeFile()` in `shared/api/index.js`, for example `layers/mail/server/api/messages.get.js`.

```js
import { list } from '#shared/api/mail.js'

export default defineApiRoute(list, async ({ event, query }) => {
  const r = await useMailStore(event).listMessages(query.folder, query)
  return { folder: query.folder, page: query.page, size: query.size, threaded: query.thread, ...r }
})
```

`defineApiRoute` checks `X-Boomail: 1`, the session, params, query, body and the response. Throw `BoomailError` from `#shared/errors.js` for errors.

## Components

```pug
<template lang="pug">
.reader
  bm-button(icon="reply" :label="$t('mail.reply')" @click="reply")
</template>

<script>
export default {
  data() { return { busy: false } },
  methods: { reply() { this.$router.push(href('compose', { mode: 'reply', folder: this.folder, uid: this.uid })) } }
}
</script>

<style lang="stylus" scoped>
.reader
  color var(--bm-text)
</style>
```

Components reach core through `this.$api`, `this.$session`, `this.$prefs`, `this.$events`, `this.$registry`, `this.$t` and `this.$toast` (see `shared/plugins.js`). Shared client state lives in store modules built with `reactive()`.

Layer order: Nuxt adds every directory in `layers/` and orders them itself, so no two layers may define the same page, component, route or plugin name. A plugin that uses another layer's plugin declares it with the object form, for example `defineNuxtPlugin({ name: 'mail:actions', dependsOn: ['core:registry'], setup(nuxtApp) { ... } })`. Core names its plugins `core:api`, `core:session`, `core:prefs`, `core:events`, `core:registry`, `core:i18n` and `core:toast`.

## Tests

- Vitest runs without `.nuxt`. Test files end in `.test.js`, usually in `layers/<layer>/test/`.
- Component tests start with `// @vitest-environment happy-dom` and mount with the plugin stubs:

```js
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPluginStubs } from '#shared/plugins.js'
const stubs = createPluginStubs({ reactive, api: { 'mail.list': () => page } })
mount(MessageList, { global: { mocks: stubs.globals } })
```

- Stream routes (`responseType: 'sse'`, such as `ai.chat`) are tested with `callStreamRoute(endpoint, handler, { body, stopAfter })` from `#test/contract.js`, which collects the checked events.
- Route tests use `#test/contract.js`. `callRoute` checks the request, calls the route like a browser, and checks the response against `shared/api`:

```js
import { callRoute, setServerStubs } from '#test/contract.js'
import { list } from '#shared/api/mail.js'
import handler from '../server/api/messages.get.js'
setServerStubs({ mailStore: { listMessages: async () => ({ uidValidity: 1, total: 0, messages: [] }) } })
const res = await callRoute(list, handler, { query: { folder: 'INBOX' } })
```

- Adapters pass the shared suites in `shared/adapters.js` (`mailStoreSuite`, `submitterSuite`, `sieveStoreSuite`).
- Kit widgets are auto-registered by Nuxt only. In component tests, stub them (`global.stubs`) or import them from `#layers/kit/components/...` once track K has built them.
