# ai

The AI assistant (phase 4, `plan.html#ai`). Each user turns it on in Options › AI and enters their own OpenRouter key. The agent runs on the server, only when the user sends a message. It reads mail, keeps notes in memory and proposes drafts and moves. It never sends, moves, copies, deletes or flags mail, and never changes filters or prefs: the user's click carries out a proposal through the normal routes.

Without this layer, or with AI off, boomail is exactly as before.

## Contracts

Everything this layer codes against is in `shared/` (milestone 4.0):

| Contract | File |
| --- | --- |
| Routes and the chat stream events (`CHAT_EVENTS`, `STOP_REASONS`) | `shared/api/ai.js` |
| Tools: names, descriptions, argument and result schemas, `run(ctx, args)`, refs, envelope, proposals, `toolsForModel()` | `shared/ai-tools.js` |
| Provider interface, chunks, fake provider script format | `shared/ai-provider.js` |
| `ai.json` schema and defaults | `shared/ai-site.js` |
| `useAiStore(event)`: key, memory files, usage, saved chats and their search | `shared/ai-store.js` |
| `defineStreamRoute`, `onSessionEnd`, stubs, `createToolContext()` | `shared/server-helpers.js` |
| `registerAside` | `shared/registries.js` |
| `this.$pageContext` | `shared/page-context.js` |
| `this.$api.ai.chat(body, { onEvent, signal })` and the plugin stubs | `shared/plugins.js` |
| Prefs section `ai` | `shared/prefs/ai.js` |
| `BmMarkdown`, `BmProgress` tone, icons `assistant` and `assistantOff` | `shared/kit-api.js` (`WIDGETS_ALL`) |
| Fixtures: fake provider scripts, recorded streams, injection mail | `test/fixtures/ai/` (see its README) |

Ask the coordinator for a contract change (`contractRequests`); do not edit `shared/`.

## Who owns what

Five agents work in this layer at once. Write only your own paths.

| Agent | Paths |
| --- | --- |
| B1 loop and provider | `server/lib/agent/**` (incl. `saved.js` and `title.js`), `server/lib/providers/**`, `server/lib/tools/index.js`, `server/prompt/**`, `server/api/ai/chat.post.js`, `server/api/ai/chat/**` (`[id].get.js`, `[id].delete.js`, `[id]/stop.post.js`), `server/api/ai/chats.*`, `server/api/ai/compact.post.js` |
| B2 mail tools | `server/lib/envelope/**`, `server/lib/tools/mail/**` |
| B3 act tools | `server/lib/tools/act/**`, `server/lib/attachment-text.js` |
| B4 pane | `components/pane/**`, `components/proposals/**`, `stores/chat.js`, `plugins/ai-pane.js`, `lib/pane/**` |
| B5 options | `components/options/**`, `server/api/ai/key.*`, `server/api/ai/models.get.js`, `server/api/ai/memory.*`, `server/api/ai/memory/**`, `server/api/ai/usage.get.js`, `plugins/ai-options.js`, `lib/options/**` |
| A coordinator | `README.md`, `nuxt.config.js` |

Tests go next to the code they test, under `test/<your area>/` (for example `test/agent/`, `test/tools/mail/`, `test/pane/`, `test/options/`), so no two agents write the same file. UI texts: there is no shared `messages*.js` in this layer. B4 keeps its texts in `lib/pane/messages*.js` (keys `ai.pane.*`) and B5 in `lib/options/messages*.js` (keys `ai.options.*`); each plugin adds its own with `$t.add('ai', ...)`, in en, de, it, ka, fi and zh.

## Rules for this layer

- Server code lives in `server/lib/**`, not `server/utils/`: Nitro makes every export under `server/utils/` a global in every layer, which clashed with other layers. Import it explicitly with relative paths.
- The site file comes only from `useAiSite(event)` (`.site` is on for the site, `.value` the checked ai.json). No layer code reads `/etc/boomail/ai.json` itself.

- Only `server/**` imports `postal-mime`. Only `server/lib/attachment-text.js` imports `pdfjs-dist`, with `import()` when a PDF is read.
- Tools get `ctx.mailStore` from `readOnlyMailStore()`: read methods only.
- Mail reaches the model only as tool results from `toolResultText()`, marked untrusted.
- Never log the key, prompts or mail text. Map provider errors to `AI_*` codes.
- Run-time config (`nuxt.config.js`): `ai.provider` ('' or 'fake'), `ai.fakeScripts`, `ai.fakeScript`, `ai.openrouterUrl`.
- Tool step details: the pane's expand button on a step calls `GET /api/ai/chat/:id/step/:step`, which reads the call's arguments and result out of the chat's `messages` (`server/lib/agent/steps.js`) and shows them in `components/pane/AiStepDetails.vue` as plain text.
- Saved chats (`plan.html#ai-history`): the chat route saves each chat through `useAiStore` after every turn and compaction (`server/lib/agent/saved.js`), and names it once with the compact model (`title.js`, fake script `title`). Only core knows the file layout. The pane shows them under History (`components/pane/AiPaneHistory.vue`) and replays a saved log with `replayLog()` (`lib/pane/timeline.js`).

Tests: `npx vitest run layers/ai`.
