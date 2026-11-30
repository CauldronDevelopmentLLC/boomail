# core

The core layer owns the session (login, sign out, 8 h idle timeout, rate limit), the mail adapters (MailStore, Submitter, SieveStore: real and fake), the prefs store, the API client, the app shell and the registries for nav items, options panels and message actions. It installs the Nuxt plugins this.$api, this.$session, this.$prefs, this.$events, this.$registry, this.$t, this.$toast and this.$pageContext, and the server helpers useSession, useMailStore, useSubmitter, useSieve, usePrefs, useUploads, checkLogin, updateSessionPassword, and for the AI assistant (phase 4) defineStreamRoute, useAiStore and onSessionEnd. Core imports only from kit and shared/.

## Server

| Path | What it does |
| --- | --- |
| `server/utils/helpers.js` | The server helpers from `shared/server-helpers.js`. Nitro auto-imports them. |
| `server/api/` | `auth/login`, `auth/logout`, `session`, `folders` (GET), `prefs` (GET, PUT). |
| `server/lib/sessions.js` | In-memory sessions. The password is sealed with AES-256-GCM under a per-process key. |
| `server/lib/auth.js` | Login (IMAP LOGIN through the MailStore), logout, the `boomail_sid` cookie. |
| `server/lib/rate-limit.js` | 5 failed tries per 5 min, per IP and per address. |
| `server/lib/auth-log.js` | Failure lines in the SquirrelMail format that fail2ban reads. |
| `server/lib/prefs-store.js` | `<dataDir>/users/<address>/prefs.json`, written with temp file and rename. |
| `server/lib/adapters.js` | Picks `server/adapters/real` or `server/adapters/fake` by `BOOMAIL_BACKEND`. |
| `server/lib/uploads.js` | Temp uploads in `<uploadDir>/<session-id>/`, removed at logout or after 24 h. |
| `server/lib/cp1252.js` | Fixes windows-1252 decoding in Node 20. `server/plugins/text-decoder.js` installs it. |
| `server/utils/html-to-text.js` | `htmlToText(html, opts)` and `htmlToTextInfo(html, opts)` (below). Nitro auto-imports both. |
| `server/lib/ai.js` | `getAiSite()`: the checked `ai.json`, or `{ enabled: false }`. `aiSummary(user, doc)` and `aiEnabled(user)`: the `ai` part of the session summary. |
| `server/lib/ai-store.js` | `useAiStore`: `<dataDir>/users/<address>/ai/` (key.enc, memory files, usage.jsonl). |
| `server/lib/ai-secret.js` | The AES key for `key.enc`, derived (HKDF-SHA256) from the server secret file. |
| `server/plugins/core-ai.js` | Reads `ai.json` at start; runs every `onSessionEnd` hook with `restart` on shutdown. |

Security rules:

- The rate limit and the fail2ban log use the last `X-Forwarded-For` entry (the one Apache adds). Tries still waiting for the mail server count toward the limit. At most 3 logins per address and 50 in total wait at once.
- Sessions end after 8 h idle or 7 days after login. A password change ends the user's other sessions, and so does a login with a password other than the one those sessions hold.
- `defineApiRoute` refuses a JSON body over 64 KB with 413 before reading it. `server/lib/body-limits.js` gives some endpoints more. A route can pass `defineApiRoute(endpoint, handler, { maxBody })`. Multipart routes cap their own reads.
- At start, `server/plugins/clear-uploads.js` empties `uploadDir`. It refuses `/`, an empty path and a relative path.

Other layers can listen for the end of any session (logout or idle):

```js
import { onAnySessionEnd } from '#layers/core/server/lib/core.js'
onAnySessionEnd(({ id, user, reason }) => { ... })
```

The server helper `onSessionEnd(session, fn)` (auto-imported, `shared/server-helpers.js`) is a different function: it watches one session and calls `fn(reason)` once with `signout` (sign out, a new login in the same browser, or a password change that ends other sessions), `expired` (8 h idle or 7 days) or `restart` (server shutdown, the Nitro `close` hook). It returns `off()`. For a session that already ended, `fn('expired')` runs right after.

### AI assistant (phase 4)

- **Site file.** `aiSiteFile` (default `/etc/boomail/ai.json`; build time `BOOMAIL_AI_SITE_FILE`, run time `NUXT_AI_SITE_FILE`) is read once and checked with `checkSite()` from `shared/ai-site.js`. Missing, not JSON or not valid: AI is off for the site (a bad file is logged). Server code reads it with `getAiSite()` from `#layers/core/server/lib/ai.js`.
- **Session summary.** `ai: { site, enabled }`. site: the site file turns AI on. enabled: also prefs `ai.enabled` and a saved key (`key.enc` exists).
- **Secret.** `aiSecretFile` (default `/etc/boomail/secret`; `BOOMAIL_AI_SECRET_FILE`, `NUXT_AI_SECRET_FILE`): at least 32 bytes, any content (raw random bytes are best), boomail 0600. A readable-by-others mode is logged. With the fake backend and no such file, core makes `<dataDir>/secret` (32 random bytes, 0600). With the real backend a missing or short secret makes `getKey` and `setKey` fail with INTERNAL "AI is not set up on this server." The secret and the key are never logged.
- **useAiStore(event).** As `shared/ai-store.js`. `key.enc` is `{v: 1, iv, tag, data}` (base64), AES-256-GCM with a key derived from the secret and the address as additional data. A changed file, another secret or a file copied from another user makes `getKey()` throw `AI_KEY_INVALID` ("Enter it again"); `keyInfo()` then says `{ set: true, last4: null }`. Memory files and `key.enc` are written with a temp file, fsync and rename; `usage.jsonl` is appended. Dirs 0700, files 0600. Damaged usage lines are skipped.
- **useAiSite(event) -> { site, enabled, value }.** site: ai.json turns AI on; enabled: also prefs `ai.enabled` and a saved key; value: the checked ai.json, or the defaults with `enabled: false` when off.
- **defineStreamRoute(endpoint, handler, { maxBody }).** The shared maker with h3: CSRF, session and body checks, `text/event-stream`, a ping every 25 s, and a signal that aborts with `closed` when the browser closes the request. Body caps: `ai.chat` 4 MB, `ai.putMemory` 1 MB (`server/lib/body-limits.js`).

### htmlToText

`htmlToText(html, opts) -> string` and `htmlToTextInfo(html, opts) -> { text, links, hiddenTextRemoved, truncated }`, no packages. Time is linear: at most 256 open elements are kept (deeper elements and their text are dropped and count as hidden text), and input past 2 MB is cut (`truncated: true`). compose's converter, plus: `text [example.com]` after a link (mailto: the address; other schemes `[tel:]`; left out when the text already is the host or URL), `- ` and `1. ` list bullets with nested lists indented, and elements hidden by inline style or attribute dropped (display:none, visibility:hidden, a font size of 0 or 1px, opacity:0, mso-hide:all, color:transparent, height 0 with overflow hidden, the `hidden` attribute). `links` counts visible links with an href that is not `#...`. `hiddenTextRemoved` is true when such a hidden element held text (script, style and head do not count). opts `linkHosts`, `bullets` and `dropHidden` (all true) turn the extras off. Stylesheet rules are not seen. Source white space collapses as in a browser (pre keeps it) and blocks start a new line, so simple HTML gives the same text as compose's old converter.

Mail services are all on loopback without TLS: IMAP on 127.0.0.1:143, ManageSieve on 127.0.0.1:4190, and boomail's own Postfix submission service on 127.0.0.1:10587 with AUTH PLAIN in the clear. Change them with `BOOMAIL_IMAP_HOST`, `BOOMAIL_IMAP_PORT`, `BOOMAIL_SMTP_HOST`, `BOOMAIL_SMTP_PORT`, `BOOMAIL_SMTP_STARTTLS` (`1` turns STARTTLS on), `BOOMAIL_SIEVE_HOST` and `BOOMAIL_SIEVE_PORT` at build time, or `NUXT_MAIL_IMAP_HOST`, `NUXT_MAIL_IMAP_PORT`, `NUXT_MAIL_SMTP_HOST`, `NUXT_MAIL_SMTP_PORT`, `NUXT_MAIL_SMTP_STARTTLS` (`true` or `false`), `NUXT_MAIL_SIEVE_HOST` and `NUXT_MAIL_SIEVE_PORT` at run time.

Settings come from runtime config (`nuxt.config.js` in this layer). Set them with `BOOMAIL_*` at build time or `NUXT_*` at run time: `dataDir`, `uploadDir`, `cookieSecure`, `trustProxy`, `authLog`, `mail`, `aiSiteFile`, `aiSecretFile`, and `public.appName` and `public.logo` for the one install-wide name and logo.

## Client

- The top bar starts with the brand: the kit icon `brand` (a letter) and the app name (`public.appName`, default BooMail; a configured `public.logo` replaces the icon). It links to the inbox. `plugins/brand.js` sets the page title to the app name.
- `app.vue` shows the top bar (`CoreTopBar`) on every page but `/login`, the page, and the toasts.
- `layouts/default.vue` shows the top bar, then on every page the registered sidebar (`registerSidebar`, the lowest order wins; mail registers its folder pane) on the left and the page on the right, in `CoreTwoPane`. The layout stays mounted across pages. Without a sidebar the page is full width with no splitter. Pages do not wrap themselves in `CoreTwoPane`. The width is `layout.foldersWidth`, saved 400 ms after a drag or key resize ends and when the pane unmounts. An old `layout.paneWidths` is read as `foldersWidth`.
- The sidebar can be hidden with the Show folders toggle right after the BooMail brand in the top bar: pressed while the folders show (title "Hide folders"), not pressed while they are hidden (title "Show folders"). A sidebar entry's optional `tools` component sits just right of it (mail: check all folders for new mail). That is remembered for the browser session (`sessionStorage`, `stores/sidebar.js`), not in prefs, and leaves the saved width alone. Under 700 px the sidebar starts closed and opens as a drawer over the page; a backdrop tap, Escape or any navigation (such as tapping a folder) closes it. The page stays mounted in every mode.
- The top bar wraps on a narrow window; under 700 px the nav shows icons only and the address is hidden.
- `layouts/bare.vue` (login, print) has no top bar and no sidebar.
- Phase 4, the aside (`registerAside`, `components/CoreAside.vue`, `stores/aside.js`): while `$session.ai.enabled` and an aside entry is enabled, the layout shows it right of the page and the top bar ends with its toggle (`icon` while shown, `iconOff` while hidden; titles Hide assistant and Show assistant; `aria-controls="bm-aside"`). Shown or hidden is remembered in `sessionStorage` (`boomail:aside`). On a desktop a splitter on its left edge resizes it (drag, or arrow keys: Left widens); the width is saved as `layout.assistantWidth` 400 ms later (default `ASSISTANT_WIDTH`, 240 to 1000 px). Under 700 px it starts closed and opens over the page: a bottom sheet (60% high) in portrait, a right drawer in landscape. It stays open on navigation; opening the folder drawer closes it. The entry's component stays mounted in every mode. When it emits `collapse` (its own Collapse button), core hides the pane as the toggle would (remembered on a desktop, sheet or drawer shut on a phone) and moves focus to the toggle. Without the ai layer or with AI off, the DOM is as before.
- `$session.ai` (`{ site, enabled }`) comes from the summary; `$session.refresh()` reloads it. Turning prefs `ai.enabled` off hides the pane at once.
- `$pageContext` (`plugins/page-context.js`, `core:page-context`; the store is `stores/page-context.js`) is `createPageContext()` from `shared/page-context.js`.
- Streaming API methods (`this.$api.ai.chat(body, { onEvent, signal })`): fetch, then `readEvents()` from `lib/api-client.js` parses the SSE frames (CRLF, split chunks, comments and pings). Each event is checked; a bad or unknown event rejects with INTERNAL and closes the request. An error status rejects with its code (401 signs out). Abort rejects with AbortError and closes the request. An error thrown by onEvent rejects the call as it is.
- `middleware/auth.global.js` sends signed-out users to `/login` with replace.
- Sign out, any 401 from the API and the SSE `session` `expired` event clear every store and call `router.replace('/login')`. Feature stores register their clear function with `onClear()` from `stores/reset.js`.
- `stores/folders.js` holds the folder tree from `GET /api/folders`. SSE `folder` events update its counts. `folders.ordered` and `folders.orderedSubscribed` give it in display order.
- `lib/folder-order.js`: `orderFolders(folders, { subscribedOnly, delimiter, keep })`, the one folder tree order for every layer (INBOX, then Drafts, Sent, Trash, Spam, Junk, Archive, then by name; subtrees under their parent; missing parents as stand-ins). Rows add `depth`, `selectable` and `placeholder`. Import it from `#layers/core/lib/folder-order.js`.
- The theme: core sets `<html data-theme="<id>">` and calls the Nuxt hook `boomail:theme` with the id. The themes layer applies the colors.
- `messages/en.js` holds core's text. Each layer adds its own with `$t.add(layer, messages)`.

## Tests

`npx vitest run layers/core`. Server tests use a fake backend module and temp directories. Tests that need Dovecot and Postfix are skipped; they run on staging.
