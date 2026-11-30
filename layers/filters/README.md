# filters

The filters layer owns the filter editor page, the rules JSON and the Sieve script generator. It saves the user's script "boomail" over ManageSieve with CHECKSCRIPT, PUTSCRIPT and SETACTIVE, and opens a script edited elsewhere read-only.

## Files

| Path | What it does |
| --- | --- |
| `lib/generate.js` | Turns rules into the Sieve script. Writes the rules JSON as base64 in `# boomail-rules:` lines at the top, and reads it back. Never parses Sieve. |
| `lib/service.js` | Loads and saves filters through a SieveStore. Maps a CHECKSCRIPT or PUTSCRIPT error line to `rules[n]`. |
| `lib/deadline.js` | Client deadlines for load and save, and the text for a failed request. |
| `lib/rules.js` | Editor helpers: rows, move, remove, find, local checks, and the folder menu in tree order (subscribed folders, plus any folder a rule uses). |
| `lib/register.js`, `plugins/filters.js` | Adds the Filters panel to Options (`/options/filters`, order 360) and this layer's text. |
| `server/api/filters.get.js`, `filters.put.js` | `GET` and `PUT /api/filters`. |
| `components/FilterEditor.vue`, `components/FilterRuleRow.vue` | The editor, shown as the Filters panel in Options: one table, "If [field] contains [text] move to [folder]", with an Add rule row at the bottom on the same columns. The folder menus use core's folder store. It shows 200 rules at a time, plus any rule with an error. It asks before you leave with unsaved changes. |
| `pages/filters.vue` | Sends old `/filters` links to `/options/filters`. |
| `messages.js` | English text. |

## Rules

- The first rule that matches moves the message and stops.
- The active script is the one Dovecot runs. boomail edits "boomail" when it is active or when no script is active. Any other active script, or a "boomail" script without the rules comment, opens read-only, and `PUT` answers `SIEVE_READONLY`.
- The read-only view offers "Replace with boomail rules". After a confirm, the editor starts with no rules, and the first save sends `replace: true`, which overwrites the old script and makes "boomail" active.
- A new rule goes at the end of the list, as in SquirrelMail.
- Nothing spins forever. `GET` answers `MAIL_SERVER` ("The filter service did not answer. Try again in a minute.") when ManageSieve takes over 15 s, and `PUT` over 60 s (`TIMEOUTS` in `lib/service.js`). The editor also gives up after 20 s to load and 75 s to save (`lib/deadline.js`). Every load failure shows its message and Try again.
- Rules use `fileinto` without `:create`. A rule whose folder was deleted does not recreate it; Sieve keeps that mail in INBOX, as SquirrelMail did.
- Text and folder names cannot hold line breaks or control characters (`BAD_REQUEST`, field `rules[n].value` or `rules[n].folder`).
- 1,700 synthetic rules make a script of about 430 KB, under Dovecot's 1 MB default.

## Tests

`npx vitest run layers/filters`. The Playwright test is `test/e2e/filters.spec.js`.
