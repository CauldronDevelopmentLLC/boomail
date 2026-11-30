# password

The password layer owns the Password options panel and `POST /api/password`.

## How it works

1. The panel (`components/PasswordChangePanel.vue`) asks for the current password and the new one twice. It checks the rules in `lib/policy.js` before it sends: at least 8 characters, not only spaces, no control characters, not the current password, not the address.
2. The route (`server/api/password.post.js`) checks the same rules (`PASSWORD_WEAK`, field `next`).
3. It checks the current password with core's `checkLogin({ user, password })`, a fresh IMAP login (`PASSWORD_WRONG`, field `current`). Five wrong tries in five minutes give `RATE_LIMITED`.
4. It writes the new password through a runner (`server/lib/password.js`):
   - real: boomail edits the Dovecot passdb itself (`server/lib/passdb.js`, runtime config `passdbPath`, default `/var/www/etc/dovecot/passdb`). It needs group write access to passdb and to its directory (for the lock file and the atomic rename). It checks the current password against the line's hash again (SHA512-CRYPT or MD5-CRYPT), writes `{SHA512-CRYPT}$6$<salt>$<hash>`, and keeps every other byte. It refuses a symlinked passdb and an address with no entry or two entries.
   - fake: an in-memory map. After a change, only the new password counts as the current one.
5. It calls core's `updateSessionPassword(event, password)`, so the session keeps working.

Only one change per user runs at a time; a second one gets `RATE_LIMITED`. Each try counts before the check runs, so parallel requests cannot get past the limit.

## Locking and writing

- Changes in one process run one at a time. Across processes, passdb.js takes `<passdb>.lock` with an exclusive create and waits up to 5 s.
- A lock is stale only when it is older than 60 s and its pid is not running. To break it, passdb.js renames it aside, checks it is the same file, and only then removes it. It never removes a lock file it did not create.
- Just before the replace, it checks it still holds the lock.
- It writes a temp file in the same directory with passdb's mode and group, fsyncs it, and renames it over passdb.

## Errors

| passdb code | API error |
| --- | --- |
| `PASSWORD_WRONG` (unknown address or wrong current password) | `PASSWORD_WRONG`, field `current` |
| `PASSWORD_WEAK` | `PASSWORD_WEAK`, field `next` |
| `BUSY` (lock held for 5 s) | `MAIL_SERVER` (try again) |
| `UNAVAILABLE` (passdb missing, no write access) | `MAIL_SERVER`: "Password changes are not set up on this server." |
| `BAD_INPUT`, `ERROR` | `INTERNAL` |

Set the passdb path with `NUXT_PASSDB_PATH`.

## Tests

`npx vitest run layers/password` runs the policy, service, passdb (crypt vectors, locks and races, atomic writes on temp files), passdb runner, route contract, panel and registry tests. `test/e2e/password.spec.js` changes the password in the browser on the fake backend.
