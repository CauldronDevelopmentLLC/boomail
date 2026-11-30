# boomail runbook

You run these steps by hand. Nothing in the repo applies them.

- **Staging** puts boomail at `https://<site>/boomail/` on each site whose vhost includes it. Your vhost generator chooses those sites. `/webmail` stays on SquirrelMail on every site. Mail delivery does not change.
- **Cutover** makes Postfix deliver through Dovecot LMTP with Sieve (all domains at once), then moves `/webmail` to boomail one site at a time.
- **Rollback**: every step has a one-line undo. Nothing rolls back by itself.

Applying and checking are separate jobs. `deploy.sh` and `stage.sh` apply changes and report what they did; they run no result checks. `check.sh` verifies the result, read-only, and changes nothing. Each step below is: apply with `stage.sh <step>` (or `deploy.sh`), then the person checking runs `check.sh <step>`.

Placeholders: `<server>` is how you reach the server over SSH as root. `<site>` is a vhost name, used only in the checks you ask for. `<you@your-domain>` is a mailbox you own. `<sha>` is the short commit of a release.

Each command block says where it runs. **(root)** means a root shell on the server: `su -`, or ssh in as root. **(you)** means your own machine, as yourself.

## Server facts this runbook assumes

From the 2026-11-15 config capture. Check them again if the server has changed since.

- Debian 13. Postfix 3.10, Dovecot 2.4.1 with Pigeonhole, Apache 2.4 (prefork, mod_php), rspamd and OpenDKIM as milters, fail2ban. SquirrelMail runs under mod_php at `/webmail` on several sites.
- `dovecot.conf` is one file and does not include `conf.d/`. Files in `conf.d/` have no effect.
- Dovecot runs `protocols = imap pop3`. IMAP on 143 is plain on loopback (SquirrelMail uses it). `dovecot-sieve` is installed; `dovecot-managesieved` and `dovecot-lmtpd` are not.
- Postfix delivers with its own `virtual` transport (`virtual_transport` is not set). Mailboxes are `/var/spool/vmail/<domain>/<user>`, owned by uid 1000. The Dovecot userdb home is the domain directory.
- `mynetworks` includes `127.0.0.0/8`, and every global restriction list starts with `permit_mynetworks`. The public `587` and `smtps` services are used by phones and desktop clients.
- Postfix's TLS certificate names a different host than Dovecot's. Neither names `127.0.0.1`.
- The vhost files in `/var/www/*/etc/apache2.conf` come from your config generator. This runbook never edits them. The generator decides which sites include boomail's shared Apache files.
- rspamd 3.12.1 runs as a milter behind every smtpd service (`smtpd_milters`, port 11332), the authenticated 587 and smtps submissions included. `/etc/rspamd/local.d/actions.conf` has `reject = null; add_header = 6; greylist = 4;`, so rspamd never rejects by score; at 6 its milter adds `X-Spam: Yes`, whoever sent the message. There is no `local.d/settings.conf`. OpenDKIM (`Mode sv`) signs mail from logged-in users and from its InternalHosts for every domain in its SigningTable.
- fail2ban ignores `127.0.0.1/8`. Failed logins through boomail never ban anyone in the Postfix or Dovecot jails. boomail limits login attempts itself.

## Files

| Release file | Goes to |
| --- | --- |
| `deploy/deploy.sh` | runs on your machine; copies a release to the server and installs it over ssh |
| `deploy/stage.sh` | runs from the release on the server as root; applies the staging steps below |
| `deploy/check.sh` | runs on the server; checks every step read-only and changes nothing |
| `deploy/import.sh` | runs on the server as root; imports SquirrelMail settings and filters with the release's importer |
| `deploy/systemd/boomail.service` | `/etc/systemd/system/boomail.service` |
| `deploy/systemd/boomail.env.example` | `/etc/boomail/boomail.env` (only when missing) |
| `deploy/postfix/master.cf.boomail` | appended to `/etc/postfix/master.cf`, between `# boomail: begin` and `# boomail: end` |
| `deploy/postfix/boomail-sender-self.regexp` | `/etc/postfix/boomail-sender-self.regexp` |
| `deploy/postfix/boomail-sender-domain.regexp` | `/etc/postfix/boomail-sender-domain.regexp` |
| `deploy/postfix/main.cf.cutover` | one `postconf` command (cutover) |
| `deploy/dovecot/boomail.d/50-boomail-managesieve.conf` | `/etc/dovecot/boomail.d/` (staging) |
| `deploy/dovecot/boomail.d/60-boomail-lmtp-sieve.conf` | `/etc/dovecot/boomail.d/` (cutover) |
| `deploy/dovecot/boomail.d/70-boomail-fts.conf` | `/etc/dovecot/boomail.d/` (optional `fts`) |
| `deploy/dovecot/boomail.d/65-boomail-safe-senders.conf` | `/etc/dovecot/boomail.d/` (optional `safe-senders`) |
| `deploy/dovecot/sieve/10-spam-safe-senders.sieve` | `/etc/dovecot/sieve/before.d/10-spam.sieve`, in place of the plain rule (optional `safe-senders`) |
| `deploy/safe-senders-site.js`, `deploy/safe-senders.txt.example` | run by `stage.sh safe-senders`: `/etc/boomail/safe-senders.txt` (only when missing) becomes `/etc/dovecot/sieve/global/boomail-safe-site.sieve` |
| `deploy/rspamd/boomail-dmarc.lua` | `/etc/rspamd/lua.local.d/boomail-dmarc.lua` (optional `safe-senders`) |
| `deploy/dovecot/sieve/before.d/10-spam.sieve` | `/etc/dovecot/sieve/before.d/` (cutover) |
| `deploy/apache/boomail-staging.conf` | `/etc/apache2/boomail/boomail.conf` (one shared file; vhosts `Include` it) |
| `deploy/apache/boomail-webmail.conf` | `/etc/apache2/boomail/webmail.conf` (cutover; one shared file; vhosts `Include` it) |
| `deploy/rspamd/boomail-from.lua` | `/etc/rspamd/lua.local.d/boomail-from.lua` (optional `from-check`); `stage.sh` writes its mode to `/etc/rspamd/modules.local.d/boomail_from.conf` |
| `deploy/rspamd/settings.conf.boomail` | added to `/etc/rspamd/local.d/settings.conf`, between `# boomail: begin` and `# boomail: end` (optional `outbound`) |
| `deploy/ai.json.example`, `deploy/ai-site.js` | run by `stage.sh ai`: `/etc/boomail/ai.json` (only when missing; checked against `shared/ai-site.js` first) |
| `deploy/systemd/boomail-ai.conf` | `/etc/systemd/system/boomail.service.d/50-boomail-ai.conf` (`stage.sh ai`) |
| (none; `stage.sh ai` writes it) | `/etc/boomail/secret`: 32 random bytes, created once, never replaced |
| (none; `stage.sh imap-limit` writes it) | `/etc/dovecot/boomail.d/40-boomail-imap-limit.conf` (optional) |

## Staging

### Run it

1. **(root)** Install the one package `stage.sh` leaves to you:

   ```sh
   apt install dovecot-managesieved
   ```

2. **(you)** Build the release, then copy it to the server and apply every staging step there:

   ```sh
   npm run release
   deploy/deploy.sh --first <server>
   ```

   `deploy.sh` copies the newest release to `/opt/boomail/releases/`, unpacks it and runs its `stage.sh all` as root over ssh. Add `--dry-run` to see every ssh and rsync command first. To run it by hand on the server instead **(root)**:

   ```sh
   cd /opt/boomail/releases && tar -xzf boomail-<sha>.tar.gz
   boomail-<sha>/deploy/stage.sh all /opt/boomail/releases/boomail-<sha>.tar.gz
   ```

   `stage.sh --dry-run ...` shows every command without changing anything.

3. **Your config generator.** For each site that should serve boomail, add this line inside its `<VirtualHost *:443>`, after the `Alias /webmail` block, and regenerate:

   ```apache
   Include /etc/apache2/boomail/boomail.conf
   ```

   Turning boomail on or off for a site means changing the generator. `stage.sh` never names a site.

4. **(root)** Check the result. `--address` adds the mail checks that need a mailbox you own; each `--site` adds the HTTPS checks for that site. Without `--site`, nothing touches a site URL.

   ```sh
   /opt/boomail/current/deploy/check.sh --address <you@your-domain> --site <site> --site <site>
   ```

5. Try it (step 10 below).

Later releases: `npm run release`, then `deploy/deploy.sh <server>` (step 4 below), then `check.sh release service`.

**What `stage.sh` does.** `stage.sh all` applies steps 1 and 3 to 9 below, in order, prints every command before it runs, and logs to `/root/boomail-backup/stage-<date>.log`. It runs no result checks. It keeps only what makes applying a change safe:

- **Preconditions** stop a step before it starts: root, a release in place, Node 20.19 or newer, `dovecot-managesieved` installed.
- **Config gates:** `postfix check` before `postfix reload`, `doveconf -n` before Dovecot reloads, `apache2ctl configtest` before Apache reloads. When a gate fails, nothing is reloaded. The run stops, says the edited config is on disk but NOT loaded, and prints the exact `stage.sh rollback <step>` command. Run it before anything restarts or reloads that service.
- `stage.sh rollback apache` refuses to remove a file that a vhost still includes, because Apache would then fail on the missing `Include`.

Nothing rolls back by itself. Every step is safe to run again. Appended blocks in `master.cf` and `dovecot.conf` sit between `# boomail: begin` and `# boomail: end`, so a rollback removes exactly that block.

| Command | Does |
| --- | --- |
| `stage.sh <step>` | apply one step: `backup`, `user`, `release <tarball>`, `service`, `passwd`, `postfix`, `sieve`, `apache`, `apache-cutover` |
| `stage.sh sender-check`, `from-check` (`--log-only` or `--enforce`), `outbound` | the optional sender ownership steps; see "Sender ownership (optional)" |
| `stage.sh fts` | optional full-text search; see "Full-text search (optional)" |
| `stage.sh safe-senders` | optional safe senders (spam whitelists); see "Safe senders (optional)" |
| `stage.sh ai`, `stage.sh imap-limit [<n>]` | the assistant, and the optional IMAP limit; see "The assistant (phase 4 staging)" |
| `stage.sh rollback <step>` | undo one step |
| `stage.sh --dry-run <command>` | print what would run, change nothing |
| `check.sh [step...]` | check the given steps, or all staging steps; read-only |
| `check.sh --address <you@your-domain> postfix` | adds the owner lookup and the no-login refusal |
| `check.sh --site <site> apache` | adds HTTPS checks for that site (200, security headers, 413); repeatable |
| `check.sh sender-check from-check outbound fts safe-senders ai imap-limit` | the optional steps; checked only when named |

To undo all of staging: `stage.sh rollback` with `apache` (after removing the generator lines), `sieve`, `postfix`, `passwd`, `service`, `release`, `user`, in that order.

### The steps, by hand

Use these to see what `stage.sh` does, or to fix one step by hand. Each step's **Check** is what `check.sh <step>` runs.

#### 1. Back up

**(root)**

```sh
B=/root/boomail-backup/staging; mkdir -p /root/boomail-backup && mkdir $B
cp -a /etc/postfix/master.cf /etc/dovecot/dovecot.conf /var/www/etc/dovecot/passdb $B/
postconf -M 587/inet smtps/inet > $B/postconf-M-public.txt
```

- **Check:** `ls -l /root/boomail-backup/staging` lists `master.cf`, `dovecot.conf`, `passdb` and `postconf-M-public.txt`.
- **Rollback:** nothing changed. `stage.sh` keeps the first backup and never overwrites it.

#### 2. Install ManageSieve and check Node

**(root)**

```sh
apt install dovecot-managesieved
node --version
```

- **Check:** `dpkg -l dovecot-managesieved | tail -1` starts with `ii`. Node prints `v20.19` or newer. `doveconf protocols` still prints `imap pop3`, because the package's `conf.d` file is not included. `stage.sh all` stops before any change if either is missing.
- **Rollback:** `apt purge dovecot-managesieved`

#### 3. Create the boomail user

**(root)**

```sh
useradd --system --home-dir /var/lib/boomail --no-create-home --shell /usr/sbin/nologin boomail
mkdir -p /opt/boomail/releases /etc/boomail
```

- **Check:** `id boomail` prints a uid and gid.
- **Rollback:** `userdel boomail` (`stage.sh` also removes the directories when they are empty).

#### 4. Build and install a release

**(you)**, in the repo, with the commit you want to ship checked out:

```sh
npm run release
deploy/deploy.sh <server>
```

`deploy/release.js` exports HEAD with `git archive` into a temp directory, so uncommitted files never ship. It runs `npm ci` and `npm run ci` there and stops if CI fails (`--skip-ci` skips that). Then it runs `nuxt build` with `NUXT_APP_BASE_URL=/boomail/` and `BOOMAIL_BACKEND=real`, drops the source maps, and stops if the build holds a path of your machine. It writes `releases/boomail-<sha>.tar.gz` with `.output/`, `deploy/` and `VERSION`. `--link-modules` copies this checkout's `node_modules` instead of running `npm ci`, when the dependencies match HEAD.

`deploy/deploy.sh <server>` never builds. `<server>` is an ssh destination that logs in as root, such as `root@host.example` or a host alias. It:

1. picks the newest `releases/boomail-*.tar.gz` (or the one you name after `<server>`),
2. reads and prints the server's current version (it never asks),
3. copies the tarball to `/opt/boomail/releases/` with rsync over ssh (scp without rsync),
4. unpacks it and runs its own `deploy/stage.sh release <tarball>`, which switches `/opt/boomail/current` and restarts boomail if it was running,
5. prints the old version, the new version, the rollback command and the `check.sh` command.

It runs no result checks and never rolls back by itself. `--dry-run` prints the ssh and rsync commands and contacts nothing. `--ssh-opts "-p 2222"` passes options to ssh. There are no checksum files: rsync and ssh check the transfer, and gzip checks its own CRC when the tarball is unpacked.

By hand instead: copy the tarball to `/opt/boomail/releases/`, then **(root)**:

```sh
cd /opt/boomail/releases && tar -xzf boomail-<sha>.tar.gz
chown -R root:root /opt/boomail/releases/boomail-<sha>
readlink /opt/boomail/current > /opt/boomail/previous 2>/dev/null || true
ln -sfn /opt/boomail/releases/boomail-<sha> /opt/boomail/current.new && mv -T /opt/boomail/current.new /opt/boomail/current
systemctl restart boomail
```

`boomail-<sha>/deploy/stage.sh release /opt/boomail/releases/boomail-<sha>.tar.gz` does the same. On the very first release, step 5 starts the service instead.

- **Check** (`check.sh release service`): `cat /opt/boomail/current/VERSION` shows the commit you built and `base /boomail/`. `curl -sI http://127.0.0.1:3100/boomail/ | head -1` prints `200`.
- **Rollback:** `/opt/boomail/current/deploy/stage.sh rollback release` **(root)**, or by hand: `ln -sfn "$(cat /opt/boomail/previous)" /opt/boomail/current.new && mv -T /opt/boomail/current.new /opt/boomail/current && systemctl restart boomail`. After the first release there is no previous one, so run `rm /opt/boomail/current` instead.

#### 5. Start the service

**(root)**

```sh
D=/opt/boomail/current/deploy
install -m 0644 $D/systemd/boomail.service /etc/systemd/system/boomail.service
install -m 0640 -g boomail $D/systemd/boomail.env.example /etc/boomail/boomail.env
systemctl daemon-reload
systemctl enable --now boomail
```

`stage.sh` installs the env file only when it is missing, so your edits stay.

- **Check:** `curl -sI http://127.0.0.1:3100/boomail/ | head -1` prints `HTTP/1.1 200 OK`, and `ss -ltn 'sport = :3100'` shows `127.0.0.1:3100` only.
- **Rollback:** `systemctl disable --now boomail && rm /etc/systemd/system/boomail.service && systemctl daemon-reload`. `stage.sh` also removes the env file when it is unchanged from the example.

#### 6. Let boomail write passdb

boomail changes a password by rewriting the Dovecot passdb itself: it checks the current password, takes a lock file next to passdb, writes a temp file there, and renames it over passdb. So the boomail user needs to write the file and create files in its directory. Nothing else changes, and boomail still never gains privileges.

**(root)** (`stage.sh passwd`):

```sh
stat -c '%n %u:%g %a' /var/www/etc/dovecot /var/www/etc/dovecot/passdb   # note these for the rollback
chgrp boomail /var/www/etc/dovecot /var/www/etc/dovecot/passdb
chmod g+rwx,-t /var/www/etc/dovecot
chmod g+rw /var/www/etc/dovecot/passdb
```

`stage.sh passwd` records the original owner and mode in `/root/boomail-backup/passwd-perms.txt` the first time it runs, and keeps that record on later runs. `boomail.service` makes `/var/www/etc/dovecot` its one writable path (`ReadWritePaths=`). boomail reads the passdb path from `NUXT_PASSDB_PATH` (default `/var/www/etc/dovecot/passdb`).

- **Check** (`check.sh passwd`, as root; it never touches passdb):
  - `stat -c '%G %a' /var/www/etc/dovecot /var/www/etc/dovecot/passdb` shows group `boomail` with the group write bit on both, and no sticky bit on the directory.
  - `runuser -u boomail -- test -w /var/www/etc/dovecot/passdb && echo ok` and `runuser -u boomail -- test -w /var/www/etc/dovecot -a -x /var/www/etc/dovecot && echo ok` both print `ok`.
- **Rollback:** `stage.sh rollback passwd` puts back the owner and mode recorded in `/root/boomail-backup/passwd-perms.txt`. By hand: `chown <uid>:<gid>` and `chmod <mode>` on both, with the values you noted.

**The risk you accepted.** boomail can now rewrite passdb. If boomail is compromised, the attacker can set any user's password hash, and with it read that user's mail. The service's hardening (no privileges, read-only file system apart from this directory and its own state) limits what else it can reach.

**Your config generator writes `/var/www/etc/`.** If it recreates passdb or resets its group or mode, boomail can no longer change passwords (`check.sh passwd` fails; logins still work). Add these lines to the generator, after it writes passdb. They are the commands `stage.sh passwd` runs, and safe to repeat:

```sh
chgrp boomail /var/www/etc/dovecot /var/www/etc/dovecot/passdb
chmod g+rwx,-t /var/www/etc/dovecot
chmod g+rw /var/www/etc/dovecot/passdb
```

Until then, run `check.sh passwd` after each generator run that touches `/var/www/etc/dovecot`, and `stage.sh passwd` if it fails.

**SquirrelMail's change password page** rewrites passdb with `sed -i`, which replaces the file. Whether the new file keeps group `boomail` and mode `g+w` depends on the user SquirrelMail runs as: if that user may not set group `boomail`, the new file gets that user's group and boomail loses write access. Run `check.sh passwd` after a password change in SquirrelMail, and `stage.sh passwd` if it fails. The reverse also holds: once boomail changes a password, passdb belongs to `boomail:boomail`, so SquirrelMail can write it only if its user is in group `boomail`.

#### 7. Add the Postfix service on 127.0.0.1:10587

**(root)**

```sh
D=/opt/boomail/current/deploy
install -m 0644 $D/postfix/boomail-sender-self.regexp $D/postfix/boomail-sender-domain.regexp /etc/postfix/
{ echo; echo '# boomail: begin'; cat $D/postfix/master.cf.boomail; echo '# boomail: end'; } >> /etc/postfix/master.cf
postfix check && postfix reload
```

The public `587` and `smtps` services do not change.

- **Check:**
  - `ss -ltn 'sport = :10587'` shows `127.0.0.1:10587` only.
  - `postconf -M 587/inet smtps/inet | diff - /root/boomail-backup/staging/postconf-M-public.txt` prints nothing.
  - `postconf -P | grep '^127.0.0.1:10587/'` lists the service's overrides, and `postconf -P | grep '^127.0.0.1:10587/' | grep -c permit_mynetworks` prints `0`.
  - The owner lookup works for your address, an alias and a catch-all address:

    ```sh
    MAP=$(postconf -P 127.0.0.1:10587/inet/smtpd_sender_login_maps | sed 's/^[^=]*= //')
    postmap -q <you@your-domain> "$MAP"
    postmap -q anything@<catch-all domain> "$MAP"
    postmap -q <alias of an alias of you> "$MAP"
    ```

    The first prints your address. The second prints the catch-all's owner and the address itself. The third lists every hop of the chain, ending with your login (up to 4 hops). smtpd stops at the first key that answers, so every lookup runs inside one map (`boomail-sender-domain.regexp` for `@domain`). An alias that points to several addresses is not followed further.
  - Without a login, Postfix refuses mail even from loopback. Send one command at a time and wait for each reply: Postfix answers `554 5.5.0 Error: SMTP protocol synchronization` to a client that sends ahead without logging in.

    ```sh
    exec 3<>/dev/tcp/127.0.0.1/10587
    smtp() { [ -n "$1" ] && printf '%s\r\n' "$1" >&3; while IFS= read -r -t 5 l <&3; do echo "$l"; [[ $l =~ ^[0-9]{3}( |$) ]] && break; done; }
    smtp ''                               # 220 greeting
    smtp 'EHLO localhost'                 # the 250 lines include AUTH PLAIN
    smtp 'MAIL FROM:<you@your-domain>'
    smtp 'RCPT TO:<someone@example.org>'  # 554 5.7.1 ... Access denied (or 530 5.7.0 ... authentication required)
    smtp 'QUIT'; exec 3>&-
    ```

    The EHLO reply lists `AUTH PLAIN`. The RCPT reply (or already the MAIL reply) is `554 5.7.1` or `530 5.7.0`.

  `check.sh --address <you@your-domain> postfix` runs the last two checks too.
- **Rollback:** remove the lines from `# boomail: begin` to `# boomail: end` in `/etc/postfix/master.cf`, then `postfix check && postfix reload`. `stage.sh rollback postfix` does exactly that and leaves later edits alone.

**About rate limits.** The global per-client limits (20 messages and 20 recipients a minute, 40 AUTH attempts a minute) count by client IP. Every boomail user arrives from 127.0.0.1, so those limits would throttle all users together. The service exempts 127.0.0.1, the same as today's global exemption for `mynetworks`. Postfix sets no per-user sending limit. If you want one, rspamd's ratelimit module can limit by `sasl_username`.

#### 8. Turn on ManageSieve on 127.0.0.1:4190

**(root)**

```sh
D=/opt/boomail/current/deploy
for d in /var/spool/vmail/*/; do install -d -o 1000 -g 1000 -m 0700 "${d}sieve"; done
mkdir -p /etc/dovecot/boomail.d
install -m 0644 $D/dovecot/boomail.d/50-boomail-managesieve.conf /etc/dovecot/boomail.d/
printf '\n# boomail: begin\n!include_try /etc/dovecot/boomail.d/*.conf\n# boomail: end\n' >> /etc/dovecot/dovecot.conf
doveconf -n > /dev/null && systemctl reload dovecot
```

- **Check:**
  - `doveconf protocols` prints `imap pop3 sieve`.
  - `doveconf -n | grep -A5 'service managesieve-login'` shows `listen = 127.0.0.1` and `port = 4190`.
  - `ss -ltn 'sport = :4190'` shows `127.0.0.1:4190` only.
  - `doveconf -n | grep -A5 'sieve_script personal'` shows `path = /var/spool/vmail/%{user | domain}/sieve/%{user | username}`.
  - `ls -ld /var/spool/vmail/*/sieve` shows one directory per domain, owned by uid 1000.

  User scripts live outside the Maildir, in `/var/spool/vmail/<domain>/sieve/<user>/`, with the active link at `/var/spool/vmail/<domain>/sieve/<user>.sieve`. The domain directories belong to root, so the loop above creates each `sieve` directory for the vmail user (uid 1000, from the userdb). Add one by hand when you add a mail domain, or run `stage.sh sieve` again. The name `sieve` must not be a mailbox user in that domain.
- **Rollback:** remove the `# boomail` block from `/etc/dovecot/dovecot.conf`, `rm -r /etc/dovecot/boomail.d`, then `systemctl reload dovecot`. `stage.sh rollback sieve` does that, checks the config with `doveconf -n` before it reloads, and removes the empty `sieve` directories. If `doveconf -n` fails during the step, `stage.sh` never reloads Dovecot and prints this rollback.

#### 9. Serve /boomail/

**(root)** One shared, host-agnostic file (`stage.sh apache`):

```sh
install -D -m 0644 /opt/boomail/current/deploy/apache/boomail-staging.conf /etc/apache2/boomail/boomail.conf
apache2ctl configtest && systemctl reload apache2
```

`/etc/apache2/boomail/` holds only this file (and `webmail.conf` after cutover): no per-site files, directories or links.

**Your config generator.** For each site that should serve boomail, add this line inside its `<VirtualHost *:443>`, after the `Alias /webmail` block, and regenerate the vhost files the way you always do:

```apache
Include /etc/apache2/boomail/boomail.conf
```

**(root)** `apache2ctl configtest && systemctl reload apache2`

- **Check** (`check.sh apache`, and `check.sh --site <site> apache` for each site you want checked):
  - `apache2ctl configtest` says `Syntax OK`, and `curl -sI http://127.0.0.1:3100/boomail/ | head -1` prints `200`. `check.sh` also lists which vhost files include `boomail.conf`.
  - With `--site`: `curl -sI https://<site>/boomail/ | head -1` prints `200`.
  - With `--site`: `curl -sI https://<site>/boomail/ | grep -i -e content-security-policy -e x-content-type-options` shows `frame-ancestors 'none'; object-src 'none'; base-uri 'none'` and `nosniff`.
  - With `--site`: `head -c 46000000 /dev/zero | curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Boomail: 1' --data-binary @- https://<site>/boomail/api/auth/login` prints `413`. Apache refuses a body over 43 MB before boomail sees it.
  - By hand: `curl -sI https://<site>/webmail/ | head -1` still answers from SquirrelMail.
- **Rollback (one site):** remove the `Include` line from that site in the generator, regenerate, and reload Apache.
- **Rollback (the file):** `stage.sh rollback apache`. It refuses while any vhost still includes `boomail.conf`; remove the generator lines first.

#### 10. Try it

In a browser at `https://<site>/boomail/`, with a test account:

- Log in. Open a folder and a message.
- Send a message to yourself. It arrives. `grep 'postfix/boomail' /var/log/mail.log | tail -3` **(root)** shows `sasl_username=` with the test address.
- Send with a From address the account does not own. boomail shows the refusal, and the log shows `Sender address rejected: not owned by user`.
- Save a filter. `doveadm sieve list -u <test address>` **(root)** lists `boomail` as `ACTIVE`.
- Leave the inbox open, send yourself a message from a phone, and watch the count change within a minute.
- Change the test account's password. The new password needs at least 8 characters. Then log in again with it.
- Open `/boomail/` on each other site and log in there too.

SquirrelMail's change password page stays on during staging. It rewrites passdb with `sed -i` and takes no lock. A change in both apps in the same second could lose one of them. That risk is small. See step 6 for what each one's rewrite does to the file's group and mode.

## Import SquirrelMail settings and filters (staging)

Do this once staging works. The release carries the importer (`tools/migrate`) and runs it with the server's Node; nothing needs npm.

1. **(root)** Write the addresses to import, one per line, into a file of your own on the server, for example `/root/import-users.txt`. `#` starts a comment. There is no default list.

2. **(root)** Dry run first. It reads everything and writes nothing:

   ```sh
   /opt/boomail/current/deploy/import.sh --users-file /root/import-users.txt --dry-run
   ```

   Read the summary: each user's prefs, filters and any warnings. The log is in `/root/boomail-backup/import-<date>.log`.

3. **(root)** The real run:

   ```sh
   /opt/boomail/current/deploy/import.sh --users-file /root/import-users.txt
   ```

   It writes each user's prefs to `<boomail data dir>/users/<address>/prefs.json` (the data dir is `NUXT_DATA_DIR` in `/etc/boomail/boomail.env`, default `/var/lib/boomail`), owned by `boomail`. Each user's filters become a Sieve script in `/var/spool/vmail/<domain>/sieve/<user>/`, with the active link `/var/spool/vmail/<domain>/sieve/<user>.sieve`, owned by uid 1000. A user who already has boomail prefs keeps them; `--force` replaces them.

What takes effect when:

- **Settings** (identities, signatures, display and folder prefs) take effect in boomail right away, at the user's next page load.
- **Sieve filters** run only at delivery, and Postfix delivers through Dovecot LMTP only after the cutover (cutover steps 5 and 6). Until then the scripts sit unused, and SquirrelMail keeps applying its own filters as before.
- Running the import again picks up changes made in SquirrelMail meanwhile only with `--force`, which replaces what the user has in boomail. Cutover step 7 says how to do that for the users who have not used boomail.

`import.sh` runs: `node /opt/boomail/current/tools/migrate/cli.js --data-dir /var/lib/squirrelmail/data --users-file <file> --out <data dir>/users --owner boomail --sieve-dir /var/spool/vmail --sieve-owner 1000:1000 [--dry-run] [--force]`.

## Cutover

Do this after staging passes. Steps 1 to 6 switch delivery for every domain at once. Step 8 switches `/webmail` for one site. Do it for one site first, and repeat it for each other site when you are ready.

boomail keeps its one base URL, `/boomail/`, so one process serves every site. At cutover, `/webmail` on a site redirects to `/boomail/`, and SquirrelMail moves to `/webmail-old` on that site.

### 1. Back up

**(root)**

```sh
B=/root/boomail-backup/cutover; mkdir $B
cp -a /etc/postfix/main.cf /etc/dovecot/dovecot.conf /var/www/etc/dovecot/passdb $B/
```

- **Check:** `ls -l /root/boomail-backup/cutover` lists the three files.
- **Rollback:** nothing changed.

### 2. Install LMTP

**(root)** `apt install dovecot-lmtpd`

- **Check:** `dpkg -l dovecot-lmtpd | tail -1` starts with `ii`.
- **Rollback:** `apt purge dovecot-lmtpd`

### 3. Check that Dovecot finds every mailbox where Postfix delivers

**(root)**

```sh
while read addr dir; do
  case "$addr" in ''|'#'*) continue;; esac
  echo "$addr  postfix=/var/spool/vmail/$dir  dovecot=$(doveadm user -f mail_path "$addr" 2>&1)"
done < /var/www/etc/postfix/vmaps.txt
```

- **Check:** on every line the two paths name the same directory (a trailing `/` does not matter). If `-f mail_path` prints nothing, read the path from `doveadm user <address>`. Stop if any line shows an error or a different path, because LMTP would bounce mail for that address.
- **Rollback:** nothing changed.

### 4. Install the global spam rule

**(root)**

```sh
D=/opt/boomail/current/deploy
install -d -m 0755 /etc/dovecot/sieve /etc/dovecot/sieve/before.d
install -m 0644 $D/dovecot/sieve/before.d/10-spam.sieve /etc/dovecot/sieve/before.d/
sievec /etc/dovecot/sieve/before.d/10-spam.sieve && chmod 0644 /etc/dovecot/sieve/before.d/*
```

- **Check:** `printf 'From: a@example.com\nSubject: t\nX-Spam: Yes\n\nt\n' > /tmp/spam.eml && sieve-test -u <you@your-domain> /etc/dovecot/sieve/before.d/10-spam.sieve /tmp/spam.eml` lists `store message in folder: Spam`. As root, `sieve-test` needs `-u` with a mail user, or it stops with "User is missing UID". It only shows what would happen; nothing is delivered.
- **Rollback:** `rm -r /etc/dovecot/sieve`

### 5. Turn on LMTP and Sieve in Dovecot

**(root)**

```sh
D=/opt/boomail/current/deploy
install -m 0644 $D/dovecot/boomail.d/60-boomail-lmtp-sieve.conf /etc/dovecot/boomail.d/
doveconf -n > /dev/null && systemctl reload dovecot
```

- **Check:** `doveconf protocols` prints `imap pop3 sieve lmtp`. `ls -l /var/spool/postfix/private/dovecot-lmtp` shows a socket owned by `postfix`.
- **Rollback:** `rm /etc/dovecot/boomail.d/60-boomail-lmtp-sieve.conf && systemctl reload dovecot`

### 6. Point Postfix at LMTP

**(root)**

```sh
postconf -e 'virtual_transport = lmtp:unix:private/dovecot-lmtp'
postfix reload
```

- **Check:** `printf 'Subject: lmtp test\n\ntest\n' | /usr/sbin/sendmail <you@your-domain>`, then `grep dovecot-lmtp /var/log/mail.log | tail -3` shows `status=sent`, and the message is in your inbox.
- **Rollback:** `postconf -X virtual_transport && postfix reload`. Mail that Sieve already filed stays in its folders.

### 7. Run the final import

Run the import once more, so settings and filters changed in SquirrelMail since staging come over. See "Import SquirrelMail settings and filters (staging)" above.

Without `--force` the import keeps every `prefs.json` that exists and every `boomail.sieve` that differs, so for users imported at staging it changes nothing. It cannot tell a file the user saved in boomail from one the first import wrote; "(saved in boomail?)" is only a guess. So:

1. Dry run for everyone: `/opt/boomail/current/deploy/import.sh --users-file /root/import-users.txt --dry-run`. A script listed as "already up to date" has no filter changes either way.
2. Make a list of the users who have **not** used boomail since staging, for example `/root/import-force.txt`.
3. Re-import only those: `/opt/boomail/current/deploy/import.sh --users-file /root/import-force.txt --force`. Each replaced file is backed up next to it as `.bak-<time>`.

Users who did use boomail keep what they have there.

- **Check:** for a user with filters, `doveadm sieve list -u <address>` **(root)** lists `boomail` as `ACTIVE`.
- **Rollback:** `doveadm sieve deactivate -u <address> boomail` **(root)** for each user.

### 8. Switch /webmail, one site at a time

**(root)** Once: install the shared cutover file (`stage.sh apache-cutover`):

```sh
/opt/boomail/current/deploy/stage.sh apache-cutover
```

It installs `/etc/apache2/boomail/webmail.conf`, runs `apache2ctl configtest`, and reloads Apache only if that passes. On its own it changes no site.

**Your config generator.** For one site first, add this line next to its `boomail.conf` line, and regenerate. Repeat for each other site later:

```apache
Include /etc/apache2/boomail/webmail.conf
```

The generated `Alias /webmail` can stay: Apache runs redirects before aliases.

- **Check** (`check.sh apache-cutover`, plus by hand): `curl -sI https://<site>/webmail/ | grep -i '^location'` shows `/boomail/`. `curl -sI https://<site>/webmail-old/ | head -1` answers from SquirrelMail. `/webmail` on a site you did not switch is unchanged.
- **Rollback (that site):** remove the `webmail.conf` line from that site in the generator, regenerate, and reload Apache.
- **Rollback (the file):** `stage.sh rollback apache-cutover`. It refuses while any vhost still includes `webmail.conf`.

### 9. Try it

Repeat staging step 10 by starting at `https://<site>/webmail`. Also send yourself a message that one of your filters matches, and check it lands in that folder.

## Full-text search (optional)

Without an index, Dovecot answers a body search (boomail's "Body" and "All fields" searches, in one folder or in all folders) by reading every message in the folder. On a large mailbox that takes seconds, and the all-folders search reads them all. The optional `fts` step turns on Dovecot's full-text search with fts-flatcurve: a Xapian index per folder, which answers the same search in milliseconds. It is not part of `stage.sh all`. Do it after the cutover (LMTP delivery), so new mail is indexed as it arrives.

What it changes:

- `/etc/dovecot/boomail.d/70-boomail-fts.conf` turns on the `fts` and `fts_flatcurve` plugins for IMAP, LMTP and doveadm, indexes each new message as it is saved (`fts_autoindex`), and matches words by their start (`substring_search = no`). No stemming and no stop words: a search finds words that begin with what was typed, but no longer text inside a word (see "What users notice").
- Each folder gets its index in its own directory: `/var/spool/vmail/<domain>/<user>/fts-flatcurve/` for the inbox and `/var/spool/vmail/<domain>/<user>/.<folder>/fts-flatcurve/` for the others, owned by uid 1000 like the mail.
- boomail does not change. It sends the same IMAP `SEARCH`; Dovecot answers from the index.

### 1. Install the package

**(root)** First see what apt would do. `dovecot-flatcurve` depends on exactly the installed `dovecot-core` version, so if the server is behind on Dovecot updates, apt upgrades every Dovecot package with it:

```sh
apt-get install -s dovecot-flatcurve | grep -E '^(Inst|Remv)'
apt install dovecot-flatcurve
```

It pulls in `libxapian30`. Installing it restarts Dovecot (a Dovecot package trigger), so open IMAP sessions reconnect once. It also writes `/etc/dovecot/conf.d/90-fts-flatcurve.conf`, which has no effect here because `dovecot.conf` does not include `conf.d/`. On its own the package changes nothing else.

- **Check:** `dpkg -l dovecot-flatcurve | tail -1` starts with `ii`, and `ls /usr/lib/dovecot/modules/lib21_fts_flatcurve_plugin.so` lists the plugin.
- **Rollback:** `apt purge dovecot-flatcurve`

### 2. Time a search before

**(root)** Pick a word that occurs in your mail, and time a search over all your folders. Note the time and the count:

```sh
time doveadm search -u <you@your-domain> mailbox '*' body <word> | wc -l
```

### 3. Turn it on

**(root)**

```sh
/opt/boomail/current/deploy/stage.sh fts
```

It stops when `dovecot-flatcurve` is not installed, and when `dovecot.conf` has no boomail include (staging step 8). It installs `70-boomail-fts.conf`, runs `doveconf -n`, and reloads Dovecot only if that passes. It installs no package and builds no index.

- **Check** (`check.sh fts`): `dovecot-flatcurve` is installed, `lib21_fts_flatcurve_plugin.so` is in `doveconf -h mail_plugin_dir`, the snippet is the release's, `doveconf -n` parses, `doveconf -h mail_plugins` lists `fts = yes` and `fts_flatcurve = yes`, and `doveconf -n` shows `fts_autoindex = yes` and no `substring_search = yes` (word starts only; `no` is flatcurve's default, which `doveconf -n` does not print).
- **Rollback:** `stage.sh rollback fts`. It removes the snippet, runs `doveconf -n`, and reloads Dovecot. The index files stay; see "Rollback" below.

From now on, new mail is indexed as it arrives. The mail already there is indexed the first time someone searches a folder, and that first search is slow. Build the index for existing mail now instead.

### 4. Index the existing mail

**(root)** One user first, to see how long it takes and how much disk it uses:

```sh
time doveadm index -u <you@your-domain> '*'
find /var/spool/vmail/<your-domain>/<you> -type d -name fts-flatcurve -prune -print0 | du -sch --files0-from=- | tail -1
```

Then everyone. `doveadm index -A` walks every user that `doveadm user '*'` lists, one at a time, and can run while the server is in use. On a large server, run it in `screen` or `tmux`, so a dropped ssh session does not stop it:

```sh
df -h /var/spool/vmail
time doveadm index -A '*'
find /var/spool/vmail -type d -name fts-flatcurve -prune -print0 | du -sch --files0-from=- | tail -1
```

If `doveadm user '*'` lists nobody, the userdb cannot list its users: run `doveadm index -u <address> '*'` for each address instead. Running either again only indexes what is new ("Index is already up to date").

How long and how much disk, roughly (measured with Dovecot 2.4.1 and this snippet on a test machine; the server's disks may be slower):

- Only the text of a message is indexed: headers and text parts. Attachments are not, so what counts is the text, not the Maildir size.
- About 2.5 MB of text per second, one user at a time: 150 MB of plain-text mail took about 1 minute.
- With word-start matching the index was about half the size of the text it indexes on the test machine (150 MB of text, 80 MB of index). Matching inside words too (`substring_search = yes`) made it about 2.5 times the text (390 MB), up to 4 times; on the server one 16 GiB mailbox passed 7 GiB of index half-way, so this snippet uses word starts (user decision 2026-11-23).

Measure one user, and make sure `/var/spool/vmail` has room for the total before `-A`.

### 5. Time the search after

**(root)** The same search as step 2. Expect the same count and a fraction of a second. To compare with the old way on demand, `doveadm -o fts_search=no search ...` searches without the index:

```sh
time doveadm search -u <you@your-domain> mailbox '*' body <word> | wc -l
time doveadm -o fts_search=no search -u <you@your-domain> mailbox '*' body <word> | wc -l
```

On the test machine, a body search over 20,000 messages took 1.7 s without the index and 0.04 s with it; boomail's "All fields" search over the same folder took 15 ms over IMAP.

Then in boomail: search "Body" and "All fields" for a word in one folder and in all folders.

### What users notice

Searches are fast. Upper and lower case and accents do not matter ("cafe" finds "Café"). The differences from searching without the index:

- **Word starts only.** A search finds words that begin with what was typed: "invoice" finds "invoices", "secur" finds "security", but "voice" does not find "invoice". Without the index, Dovecot also found text inside words.

- **Several words** find messages that have all of the words, anywhere in the message. Without the index, Dovecot looked for the exact text, words in that order. So such a search usually finds more than before.
- **HTML mail** is searched as text. Without the index, Dovecot also matched the HTML markup, such as words inside image links.
- **Very long words** (over 30 characters, such as a long code or a long URL without punctuation) are indexed by their first 30 characters only. A search for text further into such a word does not find it.

To match inside words too, set `substring_search = yes` in `70-boomail-fts.conf`: the index becomes about five times larger and builds about half as fast. Changing it either way needs a new index:

```sh
doveadm fts flatcurve remove -A '*'      # the old index (the plugin must still be loaded)
/opt/boomail/current/deploy/stage.sh fts   # the snippet with the new setting
```

Then run step 4 again.

### Rollback

**(root)** In this order. Dovecot must stop loading the plugin before the package goes away. While the config still names `fts_flatcurve` and the plugin file is gone, every IMAP login, LMTP delivery and doveadm command fails with `Plugin 'fts_flatcurve' not found`, and `doveconf -n` does not catch it. `check.sh fts` does (the plugin check).

```sh
doveadm fts flatcurve remove -A '*'           # the index files (needs the plugin still loaded)
/opt/boomail/current/deploy/stage.sh rollback fts
apt purge dovecot-flatcurve                   # stops and restarts Dovecot
```

If the package is already gone, remove the index files by hand: `find /var/spool/vmail -type d -name fts-flatcurve -prune -exec rm -r {} +`. Searches go back to reading every message; nothing else changes.

## Safe senders (optional)

Users can list senders whose mail skips the Spam folder, on boomail's Filters page; boomail also adds everyone the user wrote to. boomail keeps that list in a Sieve script of the user's, `boomail-safe` (never active; the user's own filters stay the active script `boomail`). The optional `safe-senders` step makes the global spam rule read those lists, plus one site-wide list for every user. Do it after the cutover (steps 1 to 7). It is not part of `stage.sh all`.

What changes:

- Mail rspamd marks `X-Spam: Yes` still goes to Spam, unless its `From` is on the user's list or on the site-wide list. Then it goes on to the user's own filters, and to the inbox if none of them files it.
- A listed sender still goes to Spam when rspamd finds a DMARC failure: the sender's domain publishes a DMARC policy of `reject` or `quarantine`, and the message passes neither SPF nor DKIM for that domain. Such a `From` is likely forged. rspamd marks it with the header `X-Boomail-DMARC: fail`, and removes any `X-Boomail-DMARC` header a message arrives with. A failure under `p=none` does not count: the domain's owner has not asked receivers to act on failures, and mailing lists and forwarders break DMARC often.
- An address matches that address only. A domain (`@example.org`) matches that domain only, not `mail.example.org`.
- Nothing else changes. rspamd scores, adds `X-Spam`, and greylists as before; a listed sender can still be greylisted. Mail without `X-Spam: Yes` is not affected. Mail from logged-in users and from the server itself (the `outbound` step) is not affected.

### The site-wide list

**(root)** `/etc/boomail/safe-senders.txt`. `stage.sh safe-senders` creates it with comments only, the first time. One entry per line:

```text
# senders whose mail skips Spam for every user
billing@example.com
@example.org            # the whole domain, not its subdomains
example.net             # the same as @example.net
```

`#` starts a comment, at the start of a line or after a space. After any change, run `stage.sh safe-senders` again: it turns the list into `/etc/dovecot/sieve/global/boomail-safe-site.sieve`. A line that is neither an address nor a domain stops it with the line number, and nothing changes. Dovecot reads the new list at the next delivery; no reload is needed for it.

### Turn it on

**(root)**

```sh
/opt/boomail/current/deploy/stage.sh safe-senders
```

It stops before any change when the cutover is not done (`dovecot.conf` has no boomail include, `60-boomail-lmtp-sieve.conf` or `/etc/dovecot/sieve/before.d/10-spam.sieve` is missing), or when a line of the list is bad. Then:

1. It installs `/etc/dovecot/boomail.d/65-boomail-safe-senders.conf`, runs `doveconf -n`, and reloads Dovecot only if that passes. The snippet tells Dovecot where `include :global` finds the site list (`/etc/dovecot/sieve/global`), and keeps the compiled spam rule per user, in `/var/spool/vmail/<domain>/sieve/.boomail-bin/<user>/` (see "Why a binary per user" below).
2. It writes the site script, then installs the new rule as `/etc/dovecot/sieve/before.d/10-spam.sieve`. Each is compiled with `sievec` to a scratch file first; a script `sievec` rejects is not installed. Each replaces the old file in one rename, then is compiled in place, as cutover step 4 does.
3. It installs `/etc/rspamd/lua.local.d/boomail-dmarc.lua`, runs `rspamadm configtest`, and reloads rspamd only if that passes.

Running it again is safe; it rewrites only what changed.

- **Check** (`check.sh safe-senders`, read-only): the rule and the snippet are the release's; `doveconf -n` parses and shows `path = /etc/dovecot/sieve/global` and the `bin_path`; the site script matches what the list gives now (else: run `stage.sh safe-senders`); both scripts are compiled; `boomail-dmarc.lua` is the release's; no user's compiled rule refers to a deleted `boomail-safe` script (see below); and the running rspamd removes an `X-Boomail-DMARC` header a test message brings (`rspamc`, nothing is delivered).
- **Rollback:** see below.

### Try it

`sieve-test` does not help here: Dovecot 2.4.1's `sieve-test` ignores the configured personal and global script locations, so it never sees either list. Deliver a test message through LMTP instead, as Postfix does (with `python3`, which fail2ban already needs). It lands in your mailbox, INBOX or Spam.

**(root)** Put a test address on the site list (or on your own list, on the Filters page), run `stage.sh safe-senders`, then:

```sh
send() { # <from> <to> <subject> [extra header line]
  printf 'From: <%s>\nTo: <%s>\nSubject: %s\nMessage-ID: <%s@example.com>\nX-Spam: Yes\n%b\ntest\n' "$1" "$2" "$3" "$(date +%s%N)" "${4:+$4\n}" |
    python3 -c 'import smtplib, sys; s = smtplib.LMTP("/var/spool/postfix/private/dovecot-lmtp"); s.sendmail(sys.argv[1], [sys.argv[2]], sys.stdin.read()); s.quit()' "$1" "$2"
}
send <listed address> <you@your-domain> 'safe senders: listed'
send someone@example.com <you@your-domain> 'safe senders: not listed'
send <listed address> <you@your-domain> 'safe senders: listed, forged' 'X-Boomail-DMARC: fail'
grep 'lmtp(<you@your-domain>).*stored mail into mailbox' /var/log/mail.log | tail -3
```

The three lines show `INBOX` (or the folder one of your filters files it in), `Spam`, `Spam`. These messages skip rspamd, so the forged one carries the header by hand. Delete them afterwards.

### Why a binary per user, and the one way it breaks

The spam rule includes each user's own list, so its compiled form differs per user. With one compiled rule in `/etc/dovecot/sieve/before.d`, which LMTP (uid 1000) cannot write, Dovecot 2.4.1 compiles the rule again for every message and logs two errors each time ("does not have permission to save global Sieve script binaries"). So the snippet keeps one compiled rule per user, where LMTP can write it.

Dovecot 2.4.1 has a bug there (tested with Debian's 2.4.1+dfsg1-6+deb13u6 and deb13u7): when a script the compiled rule includes is deleted, LMTP crashes for that user (`lmtp(<user>): Fatal: master: service(lmtp): child ... killed with signal 11`), and Postfix keeps that user's mail in its queue and retries. boomail never deletes `boomail-safe`, and `stage.sh` never deletes the site script while the rule includes it. Another ManageSieve client could delete `boomail-safe`, though. `check.sh safe-senders` lists such users. The fix, **(root)**:

```sh
rm -r /var/spool/vmail/<domain>/sieve/.boomail-bin/<user>
postqueue -f
```

Dovecot compiles the rule again at the next delivery.

### Rollback

**(root)** `stage.sh rollback safe-senders`. In this order: it puts back the plain rule (`deploy/dovecot/sieve/before.d/10-spam.sieve`, compiled with `sievec`); removes the snippet and reloads Dovecot after `doveconf -n`; removes the per-user binaries (`/var/spool/vmail/*/sieve/.boomail-bin`), then the site script and `/etc/dovecot/sieve/global`; removes `boomail-dmarc.lua` and reloads rspamd after `rspamadm configtest`. It keeps `/etc/boomail/safe-senders.txt` when you edited it, and every user's `boomail-safe` script (nothing reads them any more; boomail keeps writing them).

## Sender ownership (optional)

Today any logged-in user can send through the public `587` and `smtps` services with any envelope sender and any `From`, and OpenDKIM signs the message for that domain, so a forged message between users looks genuine. boomail's own `127.0.0.1:10587` already refuses a sender the login does not own. Three optional steps close the rest. None is part of `stage.sh all`; each has its own rollback and its own check. Start with `--log-only`, read the logs for a while, then switch to `--enforce`.

| Step | Checks | Where |
| --- | --- | --- |
| `sender-check` | the envelope sender (`MAIL FROM`) of logged-in users on `587` and `smtps` | Postfix |
| `from-check` | the header `From` of logged-in users, on every port (587, smtps, boomail's 10587) | rspamd |
| `outbound` | not a check: mail from logged-in users and from the server itself is no longer spam-scored | rspamd |

**Who owns an address.** Both checks use the same rules as `127.0.0.1:10587` (staging step 7): a login owns its own address; `/var/www/etc/postfix/valias.txt` maps an address to its owners, followed up to 4 hops (`a@x -> b@y -> login`); a catch-all key `@domain` gives its owners every address in the domain. Postfix does not follow a hop that lists several addresses; the rspamd check follows each of them (still 4 hops at most). Both read `valias.txt` as it changes: Postfix the `.db` your generator builds, rspamd the text file within 30 seconds, no reload.

**What is not checked.** Mail without a login: inbound mail, SquirrelMail (it sends on localhost port 25 without logging in), the `sendmail` command. A client on `587` or `smtps` that has not logged in is treated as before; it cannot relay anyway.

**Before `--enforce`, read the log-only results.** A user who sends as an address that is not theirs by these rules, such as a private address at another provider, or an alias your generator does not write to `valias.txt`, will be refused. Add those addresses to `valias.txt`, or accept that.

### Log-only first

**(root)**

```sh
D=/opt/boomail/current/deploy
$D/stage.sh sender-check --log-only
$D/stage.sh from-check --log-only
$D/stage.sh outbound
$D/check.sh --address <you@your-domain> sender-check from-check outbound
```

- **`sender-check`** sets two overrides on `587/inet` and `smtps/inet` with `postconf -P`: `smtpd_sender_login_maps` (the same map as the 10587 service, read from `master.cf.boomail`) and `smtpd_sender_restrictions = warn_if_reject,reject_authenticated_sender_login_mismatch,<what the service had>`. What it had is main.cf's `permit_mynetworks, reject_unknown_address`, or the service's own override. The ownership check comes first, so `permit_mynetworks` cannot skip it for a logged-in client on loopback. `reject_authenticated_sender_login_mismatch` checks logged-in clients only. It also installs the two `boomail-sender-*.regexp` files the map uses. The first run records the services' previous overrides in `/root/boomail-backup/sender-check-before.txt`. Then `postfix check`, and `postfix reload` only if that passes.
- **`from-check`** installs `/etc/rspamd/lua.local.d/boomail-from.lua` (rspamd loads every `*.lua` there) and writes the mode to `/etc/rspamd/modules.local.d/boomail_from.conf`. In log-only mode a message whose `From` the login does not own gets the symbol `BOOMAIL_FROM_NOT_OWNED` (score 0) and a log line. Then `rspamadm configtest`, and `systemctl reload rspamd` only if that passes. A reload keeps the milter answering; while rspamd is down Postfix accepts mail unscanned (`milter_default_action = accept`).
- **`outbound`** adds two rules to `/etc/rspamd/local.d/settings.conf`, between `# boomail: begin` and `# boomail: end` (any other rules in that file stay): mail from a logged-in user, and mail from loopback (`127.0.0.0/8`, `::1`), runs only `BOOMAIL_FROM_NOT_OWNED` and rspamd's own `DKIM_SIGNED` and `ARC_SIGNED`, with the `add header`, `greylist` and `rewrite subject` actions turned off. So no `X-Spam: Yes` on mail your users send, and no score. Inbound mail matches neither rule and is scored exactly as before. It stops if `settings.conf` already has a rule of the same name outside the markers. Mail from websites on this server (PHP `mail()` goes through `sendmail`, which rspamd sees as 127.0.0.1) is not scored either.

`actions.conf` does not change. The From check rejects with rspamd's forced action, which works with `reject = null` (tested against rspamd 3.12.1).

- **Check** (`check.sh sender-check from-check outbound`, read-only; `from-check` and `outbound` ask the running rspamd to scan a short test message with `rspamc`, nothing is delivered):
  - `postconf -P 587/inet/smtpd_sender_restrictions smtps/inet/smtpd_sender_restrictions` shows `warn_if_reject,reject_authenticated_sender_login_mismatch,...` (log-only) or `reject_authenticated_sender_login_mismatch,...` (enforce); `check.sh` prints the mode and fails when the two services differ.
  - `postmap -q <you@your-domain> "$(postconf -P 587/inet/smtpd_sender_login_maps | sed 's/^[^=]*= //')"` lists your address (`--address`).
  - `rspamadm configdump boomail_from` prints the mode. `runuser -u _rspamd -- test -r /var/www/etc/postfix/valias.txt && echo ok` prints `ok` (as root): rspamd must read `valias.txt`, or every alias counts as not owned.
  - The running rspamd flags `From: someone-else@example.invalid` from the login `boomail-check@example.invalid`, with the configured mode, and lets the login send as itself. In enforce mode it also answers `reject` with `From <...> is not owned by ...`.
  - `rspamadm configdump settings` lists `boomail_outbound_user` and `boomail_outbound_local`; a scan as a logged-in user and a scan from 127.0.0.1 show no scoring rule and score 0; an inbound scan still runs the scoring rules.
  - `check.sh postfix` now reports `public 587 and smtps are unchanged apart from sender-check`.

### Read the logs: who would be refused

**(root)** Envelope senders (`sender-check`), as `count login address`:

```sh
grep 'reject_warning: .*not owned by user' /var/log/mail.log |
  sed -E 's/.*<([^>]*)>: Sender address rejected: not owned by user ([^;]*);.*/\2 \1/' | sort | uniq -c
```

Header `From` (`from-check`):

```sh
grep 'boomail_from: From' /var/log/rspamd/rspamd.log |
  sed -E 's/.*From <([^>]*)> is not owned by <([^>]*)>.*/\2 \1/' | sort | uniq -c
```

Add `zgrep` over the rotated logs (`/var/log/mail.log.*.gz`, `/var/log/rspamd/rspamd.log.*.gz`) for a longer view. An empty result means nobody would have been refused.

### Then enforce

**(root)**

```sh
D=/opt/boomail/current/deploy
$D/stage.sh sender-check --enforce
$D/stage.sh from-check --enforce
$D/check.sh sender-check from-check
```

Running a step again with the other option switches the mode; the rollback record keeps the state from before the first run.

- `sender-check --enforce`: Postfix refuses the recipient: `553 5.7.1 <addr>: Sender address rejected: not owned by user <login>`.
- `from-check --enforce`: Postfix refuses the message after its data: `554 5.7.1 From <addr> is not owned by <login>`. boomail shows that refusal to the sender.

**Try it by hand** with a test account (a password is needed, so `check.sh` does not do this). `openssl s_client` is interactive: type one command at a time and wait for its reply. Postfix answers `554 5.5.0 Error: SMTP protocol synchronization` to a client that sends ahead.

```sh
# (you) the AUTH PLAIN string for the test account; read the password without echo
read -rs PW; printf '\0%s\0%s' '<test@your-domain>' "$PW" | base64; unset PW
openssl s_client -connect <mail host>:587 -starttls smtp -crlf -quiet   # or <mail host>:465 without -starttls smtp
```

Then type:

```text
EHLO client.example.net
AUTH PLAIN <the base64 string>                 -> 235 2.7.0 Authentication successful
MAIL FROM:<someone-else@your-domain>
RCPT TO:<test@your-domain>                     -> enforce: 553 5.7.1 ... not owned by user <test@your-domain>
QUIT
```

For the header check, use your own address as the envelope sender and someone else's in the `From` line:

```text
EHLO client.example.net
AUTH PLAIN <the base64 string>
MAIL FROM:<test@your-domain>
RCPT TO:<test@your-domain>
DATA
From: <someone-else@your-domain>
Subject: from-check test

test
.                                              -> enforce: 554 5.7.1 From <someone-else@your-domain> is not owned by test@your-domain
QUIT
```

In log-only mode both are accepted (the second message arrives in your inbox) and the log lines above show them.

### Rollback

Each one line, **(root)**, in any order:

- `stage.sh rollback sender-check` puts back the overrides recorded in `/root/boomail-backup/sender-check-before.txt` (`postconf -P` or `postconf -PX`), removes the record, then `postfix check && postfix reload`. It keeps the regexp files while the 10587 service uses them. By hand: `postconf -PX 587/inet/smtpd_sender_login_maps 587/inet/smtpd_sender_restrictions smtps/inet/smtpd_sender_login_maps smtps/inet/smtpd_sender_restrictions && postfix reload`, when the services had no such overrides before.
- `stage.sh rollback from-check` removes `/etc/rspamd/lua.local.d/boomail-from.lua` and `/etc/rspamd/modules.local.d/boomail_from.conf`, then `rspamadm configtest && systemctl reload rspamd`.
- `stage.sh rollback outbound` removes the boomail block from `/etc/rspamd/local.d/settings.conf` (and the file, when nothing else is left in it), then `rspamadm configtest && systemctl reload rspamd`.

`stage.sh rollback postfix` keeps the regexp files while `sender-check` is on.

## The assistant (phase 4 staging)

The AI assistant (plan `#ai`) is opt-in per user: each user turns it on and enters their own OpenRouter key in Options › AI. When `/etc/boomail/ai.json` is missing, or says `"enabled": false`, nobody sees it. boomail stays at `/boomail/` on the shared origin; there is no new host name or vhost. The `ai` step is not part of `stage.sh all`.

What changes:

- `/etc/boomail/secret` (boomail, 0600): 32 random bytes. boomail encrypts each saved AI key with it (AES-256-GCM). `stage.sh ai` creates it once and **never replaces it**: a new or lost secret makes every saved key unreadable, and each user then has to enter their key again.
- `/etc/boomail/ai.json` (root:boomail, 0640): the three models users choose from (Fast `meta/muse-ember`, the default; Balanced `openai/gpt-6.2-sol`; Best `anthropic/claude-opus-5.5`), the efforts, the 50-tool-call pause, auto-compact at 80%, the compaction model, `"dataCollection": "deny"`, and `authservId`. It is installed from `deploy/ai.json.example` only when missing, so your edits stay. Every run checks it with the same rules boomail uses (`shared/ai-site.js`).
- `/etc/systemd/system/boomail.service.d/50-boomail-ai.conf`: boomail.service allows only loopback connections, which would block calls to OpenRouter. OpenRouter's addresses change, so no allow list fits. The drop-in turns the filter around: loopback stays allowed (Dovecot, Postfix and ManageSieve are all on `127.0.0.1`); the LAN (`10/8`, `172.16/12`, `192.168/16`), carrier-grade NAT (`100.64/10`), link-local (`169.254/16`, with the `169.254.169.254` metadata address, and `fe80::/10`), IPv6 unique-local (`fc00::/7`) and multicast are denied; **any other, public, address is allowed**. Every other hardening line stays. boomail never fetches a URL found in mail.
- `/etc/systemd/system/boomail.service.d/51-boomail-ai-dns.conf`, only when `/etc/resolv.conf` names a resolver in a denied range: it allows exactly those resolver addresses, so boomail can still look up `openrouter.ai`. A resolver on loopback (`127.0.0.53`) or a public one needs nothing. Run `stage.sh ai` again after `/etc/resolv.conf` changes; `check.sh ai` catches a blocked resolver.
- Apache (`boomail.conf`): `/boomail/api/ai/chat` streams like `/boomail/api/events`: every packet flushed, a 1 h timeout, no gzip.
- Users' AI files go to `/var/lib/boomail/users/<address>/ai/` (key, memory, usage). Chats live only in memory: a restart clears them.

### Order

1. **(you)** Ship a release with the assistant: `npm run release`, then `deploy/deploy.sh <server>`.
2. **(root)** Install the new Apache file, with the chat stream. It reloads Apache only after `apache2ctl configtest`:

   ```sh
   /opt/boomail/current/deploy/stage.sh apache
   ```

3. **(root)** Find the authserv-id your server writes in `Authentication-Results`: the first word after the colon. The assistant trusts only that header (to say whether a message is genuine).

   ```sh
   grep -m1 -h '^Authentication-Results:' /var/spool/vmail/<your-domain>/<you>/cur/*
   ```

4. **(root)** Create the secret and ai.json, and install the drop-in. Without `--authserv-id` it uses Postfix's `myhostname`. It checks everything first and changes nothing when a check fails. It restarts boomail when it changed something.

   ```sh
   /opt/boomail/current/deploy/stage.sh ai --authserv-id <authserv-id>
   ```

5. **(root)** Check: `/opt/boomail/current/deploy/check.sh release service apache ai`
6. Try it (below).
7. Only if the IMAP limit is hit: "Raise the IMAP limit" below.

`stage.sh --dry-run ai` shows every command first. Running `stage.sh ai` again is safe: it never touches the secret's bytes, keeps ai.json, and fixes only owners and modes.

### Check

`check.sh ai` (read-only): the secret is a file of at least 32 bytes, boomail's, mode 600; ai.json is group boomail, mode 640, and passes the site check (it prints `AI on` or `AI off`, the models and the authserv-id); the drop-in is the release's; `systemctl show boomail -p IPAddressAllow -p IPAddressDeny` lists loopback as allowed and the LAN, link-local and multicast ranges (not `0.0.0.0/0`) as denied, which also shows systemd loaded the drop-in; every resolver in `/etc/resolv.conf` is reachable; `boomail.conf` streams `/boomail/api/ai/chat`; and, as root, boomail can read both files. By hand:


- `journalctl -u boomail --since -10min` shows no `EPERM` or `ECONNREFUSED` for OpenRouter after a chat.

### Try it

In a browser at `https://<site>/boomail/`, with a test account and your own OpenRouter key:

- Options › AI: turn it on, paste the key. It shows the last 4 characters and the three models with their prices.
- Open a message and ask for a summary. The answer appears a few words at a time. If it arrives all at once at the end, Apache is buffering: check step 2 and `check.sh ai`.
- Ask for a reply draft and open it in compose. Ask for moves and accept one.
- Check each model once. On OpenRouter, recheck the three model ids, their prices, and that each still has a provider with data collection set to deny (plan 4.10).

### Turn AI off for everyone

**(root)** Set `"enabled": false` in ai.json, check it, and restart boomail:

```sh
sed -i 's/"enabled": true/"enabled": false/' /etc/boomail/ai.json
/opt/boomail/current/deploy/stage.sh ai
systemctl restart boomail
```

boomail reads ai.json only at start. The restart stops every running turn and clears every chat. Users no longer see the pane or its toggle. Saved keys, memory and usage stay, so setting `true` again (same commands) brings everything back. Use the same steps after any other edit to ai.json: `stage.sh ai` refuses a file boomail would refuse, and boomail turns AI off for everyone while ai.json is bad.

### Raise the IMAP limit (optional)

Dovecot allows 10 IMAP connections per user and client IP. All of boomail's connections come from 127.0.0.1, so a user's boomail tabs, the assistant's tools and SquirrelMail share those 10. Phones and desktop clients connect from other addresses and are not counted with them. Raise the limit only when staging shows it is hit:

```sh
grep 'mail_max_userip_connections' /var/log/mail.log | tail -5
doveadm who <you@your-domain>
```

The first shows `Maximum number of connections from user+IP exceeded (mail_max_userip_connections=10)` when a login was refused. Then **(root)**:

```sh
/opt/boomail/current/deploy/stage.sh imap-limit 20
```

It stops when `dovecot.conf` has no boomail include (staging step 8). It writes `/etc/dovecot/boomail.d/40-boomail-imap-limit.conf` (`protocol imap { mail_max_userip_connections = 20 }`), runs `doveconf -n`, and reloads Dovecot only if that passes. New logins get the new limit. The value is 10 to 100; the default is 20. Run it again with another value to change it.

- **Check:** `check.sh imap-limit`: the snippet sets a limit and `doveconf -n` shows it.
- **Rollback:** `stage.sh rollback imap-limit` removes the snippet, runs `doveconf -n`, and reloads Dovecot. The limit goes back to 10.

### Rollback

- **Turn AI off** (above). This is the quick way back, and it keeps every user's key.
- **`stage.sh rollback ai`** **(root)** removes both drop-ins and reloads systemd, so boomail is back to loopback only. It removes ai.json when it is unchanged since `stage.sh ai` installed it; an edited ai.json stays (set `"enabled": false` in it or remove it, then restart boomail). It removes the secret only when `stage.sh ai` created it and no user has saved a key (`/var/lib/boomail/users/*/ai/key.enc`). Otherwise the secret stays, and a secret that was there before gets its old owner and mode back. Then it restarts boomail. The record of what was there before is `/root/boomail-backup/ai-before.txt`.
- **Remove the secret by hand** only when every saved key may be lost: `rm /etc/boomail/secret`. Users then enter their keys again.
- **Apache:** the chat stream line in `boomail.conf` does nothing without the assistant. To go back to the old file, roll back the release (`stage.sh rollback release`), then run `stage.sh apache` from it.
- **Users' AI files** stay in `/var/lib/boomail/users/*/ai/`. To delete all of them (keys, memory, usage): `rm -r /var/lib/boomail/users/*/ai`.

## Rollback order

To undo everything, run the step rollbacks from the bottom up: the optional `imap-limit` and `ai` (see "The assistant (phase 4 staging)", Rollback), the optional `sender-check`, `from-check` and `outbound` (any order), the optional full-text search (its own order: see "Full-text search (optional)", Rollback), the optional `safe-senders`, cutover 8 (remove the `webmail.conf` generator lines, then `stage.sh rollback apache-cutover`), 6, 5, 4, then staging (remove the `boomail.conf` generator lines, then `stage.sh rollback` with `apache`, `sieve`, `postfix`, `passwd`, `service`, `release`, `user`), then `apt purge dovecot-managesieved`. Passwords need no rollback. boomail writes `{SHA512-CRYPT}` hashes, which Dovecot and SquirrelMail already accept. If passdb itself is damaged, `cp -a /root/boomail-backup/staging/passdb /var/www/etc/dovecot/passdb` **(root)** restores it, and undoes every password change since that backup.

## Notes

- **Password changes.** boomail checks the current password against passdb itself (SHA512-CRYPT or the old MD5-CRYPT), takes `/var/www/etc/dovecot/passdb.lock`, writes a temp file in the same directory, and renames it over passdb, so Dovecot always reads a whole file. The passdb path comes from `NUXT_PASSDB_PATH`.
- **Client IP.** boomail takes the client IP from the last `X-Forwarded-For` entry. Apache's mod_proxy appends the real client address there, and `strip-client-forwarded-headers.conf` drops any copy the client sent. Do not put another proxy or CDN in front of Apache: boomail would then see that proxy's address, and its login rate limit would count every user as one.
- **Security headers.** The boomail snippet adds `Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'none'` and `X-Content-Type-Options: nosniff` with `Header setifempty`, so a header boomail sends itself wins. The attachment and source downloads send their own `sandbox` CSP. Apache's own error pages (for example a 502 while boomail restarts) get neither header.
- **Body size.** Apache caps every boomail request body at 43 MB. boomail caps each endpoint lower (the login at 64 KB).
- **One stream per tab.** Each open boomail tab holds one Apache connection for its event stream. Apache uses the prefork MPM here, so each stream holds one worker. Raise `MaxRequestWorkers` if many people keep boomail open. A running assistant turn holds one more worker until it ends.
- **Sieve storage.** User scripts live in `/var/spool/vmail/<domain>/sieve/<user>/`, with the active link at `/var/spool/vmail/<domain>/sieve/<user>.sieve`. Nothing goes in the Maildir: with Maildir++ any dot-entry there shows up as a folder. The userdb home is the shared domain directory, so the configs name these paths outright.
- **TLS on loopback.** boomail talks to IMAP (143), ManageSieve (4190) and Postfix (10587) without TLS. All three listen on 127.0.0.1 only, and neither certificate names `127.0.0.1`.
