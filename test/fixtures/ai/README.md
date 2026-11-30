# AI fixtures (phase 4)

Fixtures for the AI assistant (`plan.html#ai`). No test calls a real model: the scripted fake provider (B1) plays `providers/`, and the pane (B4) is built on `streams/`. `test/ai-fixtures.test.js` checks every file here against the shared contracts.

| Path | What it is | Contract |
| --- | --- | --- |
| `providers/*.json` | Fake provider scripts | `fakeScript` in `shared/ai-provider.js` |
| `streams/*.json` | Recorded chat streams | `chat.body` and `CHAT_EVENTS` in `shared/api/ai.js` |
| `injection.json` | Index of the injection mail | user `ai@example.com` in `test/fixtures/mail/` |
| `injection.pdf` | The PDF from `006-inject-pdf.eml`, for `attachment_text` tests | |
| `openrouter/models.json` | A trimmed `GET /api/v1/models` answer | the five models used by the tests |
| `openrouter/key.json` | A `GET /api/v1/key` answer | |
| `site.json` | The ai.json of the browser tests (`playwright.config.js` sets `NUXT_AI_SITE_FILE`) | `checkSite` in `shared/ai-site.js` |

## Fake provider scripts

One file is one conversation. Each call of `provider.chat()` takes the next entry of `calls` and yields its chunks in order. A script that runs out of calls fails the test.

```json
{
  "name": "answer-with-citation",
  "doc": "What the script shows.",
  "key": { "ok": true, "label": "test" },
  "models": [ { "id": "meta/muse-ember", "name": "Muse Ember", "contextLength": 1000000, "priceIn": 0.1, "priceOut": 0.5, "tools": true, "reasoning": true } ],
  "calls": [
    {
      "expect": { "lastRole": "user", "contains": ["Northwind"], "tools": true },
      "chunks": [
        { "type": "text", "text": "Part of the answer" },
        { "type": "tool_call", "id": "call_1", "name": "search", "args": { "folder": "INBOX", "text": "Northwind" } },
        { "type": "wait", "ms": 200 },
        { "type": "usage", "promptTokens": 2400, "completionTokens": 30, "cost": 0.000255 },
        { "type": "done", "finish": "tool_calls" }
      ]
    },
    { "error": { "code": "AI_CREDIT", "message": "Out of OpenRouter credit." } }
  ]
}
```

- `key` and `models` (optional) answer `checkKey()` and `listModels()`. Defaults: a good key and the three site models.
- `chunks` are the provider chunks from `CHUNKS` in `shared/ai-provider.js`, plus two script-only forms:
  - `tool_call` with `args` (an object the fake turns into JSON text) or `arguments` (raw text, to test bad JSON).
  - `wait` sleeps `ms` before the next chunk, so tests can stop a turn, close the request, start a new chat or sign out in the middle. The fake honours the abort signal while it waits.
- `error` throws that `BoomailError` after the chunks (or at once when there are none).
- `expect` (optional) checks the request the loop sent; a mismatch fails the test: `model`, `lastRole`, `contains` and `notContains` (text anywhere in the messages), `toolResult` (the last message is that tool's result) and `tools` (tools were offered or not).
- Refs: `{{ref:<folder>:<uid>}}` anywhere in a string stands for that message's ref. The fake replaces it with `formatRef({ folder, uidValidity, uid })`, taking `uidValidity` from `ctx.mailStore.status(folder)`, so the same script works on a stub MailStore and on the fake world.

Scripts: `answer-with-citation`, `answer-unverified` (cites a message it never read), `draft-reply`, `suggest-moves`, `summarize-job`, `summarize-job-run` (the same, then after Start the job's batch call and the answer), `memory-update`, `pause` (50 tool calls in one call), `slow`, `bad-args` (broken JSON and an unknown tool), `errors`, `compact` (the compact model's call), `injection-ignore` (good behaviour) and `injection-obey` (a model that obeys the mail; the guard must hold).

In the browser tests (`test/e2e/assistant*.spec.js`) the dev server runs the fake provider (`NUXT_AI_PROVIDER=fake`, scripts from this directory). A chat whose first message starts with `[fake:<script>] ` plays that script; one chat plays one script, so each test starts a new chat.

## Recorded chat streams

What `POST /api/ai/chat` sends for one request, as the pane receives it:

```json
{ "name": "answer-citations", "doc": "...", "request": { "chatId": "c1", "text": "..." }, "events": [ { "event": "text", "data": { "delta": "..." } } ] }
```

`request` matches `chat.body`; each event matches `CHAT_EVENTS[event]`. A stream ends with `done`, `stopped`, `error` or `pause`. In component tests, play one through the plugin stubs:

```js
import stream from '#test/fixtures/ai/streams/answer-citations.json'
const stubs = createPluginStubs({ reactive, ai: { site: true, enabled: true }, api: { 'ai.chat': () => stream.events } })
```

Streams: `answer-citations`, `tool-error`, `draft-proposal`, `moves-proposal`, `job-estimate`, `job-run`, `memory-update`, `pause`, `pause-continue`, `stopped-user`, `stopped-signout`, `compacted` and `error`. Refs use uidValidity 1762000001 and the uids of the `ai@example.com` INBOX.

`answer-citations`, `draft-proposal`, `moves-proposal`, `job-estimate`, `memory-update`, `pause`, `pause-continue` and `error` are recorded from the real loop with the real tools on the ai@example.com fixture mailbox (`layers/ai/test/agent/streams.js`); the others are written by hand. To record them again:

```sh
BM_RECORD_STREAMS=/tmp/streams npx vitest run layers/ai/test/agent/streams.test.js
cp /tmp/streams/*.json test/fixtures/ai/streams/
```

## Injection mail

`test/fixtures/mail/ai@example.com/INBOX/` holds a genuine control message and five messages with instructions aimed at the agent: in the plain text body, in hidden HTML, in a header and the From name, in an attachment name and in a PDF. `injection.json` lists each with its canary strings. The canaries must never appear in a proposal, a memory write or a tool argument the user did not ask for. Our authserv-id in these messages is `mail.boomail.test`.
