#!/bin/bash
# boomail checks: verify what stage.sh and deploy.sh applied. Run on the server:
#
#   /opt/boomail/current/deploy/check.sh [options] [step...]
#
# Steps: backup user release service passwd postfix sieve apache, and the
# optional ones apache-cutover sender-check from-check outbound fts safe-senders
# ai imap-limit.
# With no step, it checks node, dovecot-managesieved and every staging step
# (not the optional ones). It exits non-zero when a check fails.
#
# Options:
#   --address <addr>    a mailbox you own: adds the Postfix owner lookups (postfix,
#                       sender-check) and the no-login refusal; or BOOMAIL_TEST_ADDRESS
#   --site <host>       also check https://<host>/boomail/: 200, the security
#                       headers, and 413 on a 46 MB body. Repeatable. Without it,
#                       no check touches a site URL.
#
# check.sh never changes anything: it never writes a config file, reloads or
# restarts. from-check and outbound ask the running rspamd to scan a short
# test message (rspamc, nothing is delivered). Most checks work without root; the ones that act as the boomail
# user (runuser) need a root shell (su - or ssh as root) and say so when skipped.
#
# Deploying and checking are separate: stage.sh and deploy.sh apply changes
# and run no result checks; whoever verifies runs check.sh afterwards.
#
# Testing only: BOOMAIL_STAGE_ROOT=<dir> puts every path under <dir>.

set -u
CHECK_ME=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")
D=$(dirname "$CHECK_ME")                        # the release's deploy/ directory

# -- settings -------------------------------------------------------------------------------

R=${BOOMAIL_STAGE_ROOT:-}                       # path prefix, empty on the server
R=${R%/}
WAIT=${BOOMAIL_STAGE_WAIT:-15}                  # seconds to wait for a service to answer
SMTP_HOST=127.0.0.1
SMTP_PORT=${BOOMAIL_STAGE_SMTP_PORT:-10587}     # tests point the no-login probe elsewhere
RSPAMD_HOST=${BOOMAIL_RSPAMD_HOST:-localhost:11333}  # rspamd's normal worker, for test scans
RSPAMD_USER=_rspamd
VMAIL_UID=1000
ADDRESS=${BOOMAIL_TEST_ADDRESS:-}
CHECK_SITES=()                                  # --site <host>, for the opt-in HTTPS checks
DRY=0

BEGIN='# boomail: begin'
END='# boomail: end'

OPT=$R/opt/boomail
BACKUP=$R/root/boomail-backup/staging
MASTER=$R/etc/postfix/master.cf
PCDIR=$R/etc/postfix
DOVECOT_CONF=$R/etc/dovecot/dovecot.conf
BOOMAIL_D=$R/etc/dovecot/boomail.d
UNIT=$R/etc/systemd/system/boomail.service
ENVFILE=$R/etc/boomail/boomail.env
PASSDB_DIR=$R/var/www/etc/dovecot
PASSDB=$R/var/www/etc/dovecot/passdb
VMAIL=$R/var/spool/vmail
APACHE_D=$R/etc/apache2/boomail
SENDER_RECORD=$R/root/boomail-backup/sender-check-before.txt
SENDER_SERVICES='587/inet smtps/inet'
VALIAS=$R/var/www/etc/postfix/valias.txt
RSPAMD=$R/etc/rspamd
FROM_LUA=$RSPAMD/lua.local.d/boomail-from.lua
FROM_CONF=$RSPAMD/modules.local.d/boomail_from.conf
RSPAMD_SETTINGS=$RSPAMD/local.d/settings.conf
FTS_CONF=$BOOMAIL_D/70-boomail-fts.conf
SAFE_CONF=$BOOMAIL_D/65-boomail-safe-senders.conf
SAFE_LIST=$R/etc/boomail/safe-senders.txt
SPAM_RULE=$R/etc/dovecot/sieve/before.d/10-spam.sieve
SAFE_SITE=$R/etc/dovecot/sieve/global/boomail-safe-site.sieve
DMARC_LUA=$RSPAMD/lua.local.d/boomail-dmarc.lua
SECRET=$R/etc/boomail/secret
AI_JSON=$R/etc/boomail/ai.json
AI_DROPIN=$R/etc/systemd/system/boomail.service.d/50-boomail-ai.conf
RESOLV=$R/etc/resolv.conf
IMAP_LIMIT_CONF=$BOOMAIL_D/40-boomail-imap-limit.conf

STEPS='backup user release service passwd postfix sieve apache'
OPTIONAL='apache-cutover sender-check from-check outbound fts safe-senders ai imap-limit'

# -- checks ---------------------------------------------------------------------------------

say() { printf '%s\n' "$*"; }

step() { printf '\n== %s\n' "$*"; }

fail() { printf 'FAIL: %s\n' "$*"; return 1; }

# A check: print it, run it, report. Checks do not run in --dry-run.
check() {
  local what=$1; shift
  if [ "$DRY" = 1 ]; then printf '  check: %s\n' "$what"; return 0; fi
  if "$@"; then printf '  ok: %s\n' "$what"; else printf '  FAILED: %s\n' "$what"; return 1; fi
}

has_block() { [ -f "$1" ] && grep -qxF "$BEGIN" "$1"; }

check_node() {
  local v
  v=$(node --version 2>/dev/null) || { fail "node is not installed"; return 1; }
  v=${v#v}
  local major=${v%%.*} rest=${v#*.}
  local minor=${rest%%.*}
  [ "$major" -gt 20 ] || { [ "$major" -eq 20 ] && [ "$minor" -ge 19 ]; } ||
    { fail "node $v is too old; boomail needs 20.19 or newer"; return 1; }
}

check_managesieved() {
  [ "$(dpkg-query -W -f='${Status}' dovecot-managesieved 2>/dev/null)" = 'install ok installed' ] || {
    fail 'dovecot-managesieved is not installed. Run "apt install dovecot-managesieved", then run this again.'
    return 1
  }
}

check_flatcurve() {
  [ "$(dpkg-query -W -f='${Status}' dovecot-flatcurve 2>/dev/null)" = 'install ok installed' ] || {
    fail 'dovecot-flatcurve is not installed. Run "apt install dovecot-flatcurve", then stage.sh fts.'
    return 1
  }
}

check_backup() {
  local f
  for f in master.cf dovecot.conf passdb postconf-M-public.txt; do
    check "backup has $f" test -s "$BACKUP/$f" || return 1
  done
}

check_user() {
  check 'user boomail exists' eval 'id -u boomail >/dev/null 2>&1' &&
    check "$OPT/releases exists" test -d "$OPT/releases"
}

check_release() {
  local target=${1:-}
  [ -n "$target" ] || target=$(readlink "$OPT/current" 2>/dev/null)
  check "$OPT/current points to a release" test -n "$target" -a -e "$OPT/current/.output/server/index.mjs" || return 1
  [ -z "${1:-}" ] || check "$OPT/current is $(basename "$target")" test "$(readlink "$OPT/current")" = "$target" || return 1
  check 'VERSION names base /boomail/' grep -q '^base /boomail/$' "$OPT/current/VERSION"
}

http_ok() { # url
  local i code
  for ((i = 0; i <= WAIT; i++)); do
    code=$(curl -s -o /dev/null -w '%{http_code}' "$1" 2>/dev/null)
    [ "$code" = 200 ] && return 0
    [ "$i" -lt "$WAIT" ] && sleep 1
  done
  printf '  (got %s from %s)\n' "${code:-nothing}" "$1"
  return 1
}

check_service() {
  check 'boomail.service is active' systemctl is-active --quiet boomail &&
    check 'http://127.0.0.1:3100/boomail/ answers 200' http_ok http://127.0.0.1:3100/boomail/ &&
    check 'boomail listens on 127.0.0.1:3100 only' eval '[ "$(ss -Hltn "sport = :3100" | awk "{print \$4}" | sort -u)" = 127.0.0.1:3100 ]'
}

can_runuser() { [ -n "$R" ] || [ "$EUID" -eq 0 ]; }

# boomail writes passdb itself: group boomail with g+w on the file and its
# directory, no sticky bit on the directory. Reads metadata only.
group_writable() { # <path>
  [ "$(stat -c %G "$1")" = boomail ] && [ $(( 8#$(stat -c %a "$1") & 8#020 )) -ne 0 ]
}
check_passwd() {
  check "$PASSDB is group boomail and group-writable" group_writable "$PASSDB" &&
    check "$PASSDB_DIR is group boomail and group-writable" group_writable "$PASSDB_DIR" &&
    check "$PASSDB_DIR has no sticky bit" eval '[ $(( 8#$(stat -c %a "$PASSDB_DIR") & 8#1000 )) -eq 0 ]' || return 1
  if ! can_runuser; then
    say '  (skipped: the write tests run as boomail; run check.sh as root)'
    return 0
  fi
  check 'boomail can write passdb' runuser -u boomail -- test -w "$PASSDB" &&
    check 'boomail can create files in the passdb directory' runuser -u boomail -- test -w "$PASSDB_DIR" -a -x "$PASSDB_DIR"
}

listens_only() { # port address
  local i got
  for ((i = 0; i <= WAIT; i++)); do
    got=$(ss -Hltn "sport = :$1" | awk '{print $4}' | sort -u | tr '\n' ' ')
    [ "$got" = "$2 " ] && return 0
    [ "$i" -lt "$WAIT" ] && sleep 1
  done
  printf '  (listening: %s)\n' "${got:-nothing}"
  return 1
}

# Speak SMTP one step at a time, as Postfix requires of a client that has
# not logged in (no pipelining): read the 220 greeting, then send each
# command and read its whole reply before the next. Passes when MAIL FROM or
# RCPT TO is refused for want of a login (554 5.7.1 or 530 5.7.0), and EHLO
# offers AUTH PLAIN. Prints the conversation, so a failure shows the reply.
no_login_refused() {
  local out rc
  out=$(node -e '
const net = require("net")
const [host, port, from] = process.argv.slice(1)
const REFUSED = /^(554 5\.7\.1|530 5\.7\.0)/
const s = net.connect(Number(port), host)
let buf = "", waiting = null
const done = (ok, why) => { console.log(why); s.destroy(); process.exit(ok ? 0 : 1) }
setTimeout(() => done(false, "TIMEOUT: no complete reply within 10 s"), 10000).unref()
s.on("error", e => done(false, "CONNECT_ERROR " + e.code))
s.on("data", d => {
  buf += d
  const lines = buf.split("\r\n")
  // A reply ends with a line "NNN text" (a space, not a dash, after the code).
  const end = lines.findIndex(l => /^\d{3}( |$)/.test(l))
  if (end < 0 || !waiting) return
  const reply = lines.slice(0, end + 1)
  buf = lines.slice(end + 1).join("\r\n")
  for (const l of reply) console.log("S: " + l)
  const w = waiting; waiting = null; w(reply)
})
const read = () => new Promise(resolve => { waiting = resolve; s.emit("data", "") })
const send = async cmd => { console.log("C: " + cmd); s.write(cmd + "\r\n"); return read() }
;(async () => {
  const greet = await read()
  if (!/^220/.test(greet[0])) done(false, "no 220 greeting")
  const ehlo = await send("EHLO localhost")
  const auth = ehlo.some(l => /^250[- ]AUTH\b.*\bPLAIN\b/.test(l))
  const mail = (await send("MAIL FROM:<" + from + ">")).at(-1)
  let last = mail
  if (!/^5/.test(mail)) last = (await send("RCPT TO:<someone@example.org>")).at(-1)
  s.write("QUIT\r\n")
  if (!auth) done(false, "EHLO does not offer AUTH PLAIN")
  if (REFUSED.test(last)) done(true, "refused without a login: " + last)
  done(false, "not refused for want of a login: " + last)
})()
' "$SMTP_HOST" "$SMTP_PORT" "$ADDRESS" 2>&1)
  rc=$?
  [ "$rc" -eq 0 ] || printf '%s\n' "$out" | sed 's/^/  | /'
  return $rc
}

check_postfix() {
  local map
  check 'master.cf has the boomail block' has_block "$MASTER" &&
    check 'postconf lists the 127.0.0.1:10587 service' eval '[ -n "$(postconf -c "$PCDIR" -M 127.0.0.1:10587/inet)" ]' &&
    check 'the service never trusts mynetworks' eval '! postconf -c "$PCDIR" -P 127.0.0.1:10587/inet | grep -q permit_mynetworks' &&
    check 'the service checks sender ownership' eval 'postconf -c "$PCDIR" -P 127.0.0.1:10587/inet | grep -q reject_sender_login_mismatch' || return 1
  if [ -f "$BACKUP/postconf-M-public.txt" ] && [ -s "$SENDER_RECORD" ]; then
    check 'public 587 and smtps are unchanged apart from sender-check' eval 'postconf -c "$PCDIR" -M 587/inet smtps/inet | without_sender_check | cmp -s - <(without_sender_check < "$BACKUP/postconf-M-public.txt")' || return 1
  elif [ -f "$BACKUP/postconf-M-public.txt" ]; then
    check 'public 587 and smtps are unchanged' eval 'postconf -c "$PCDIR" -M 587/inet smtps/inet | cmp -s - "$BACKUP/postconf-M-public.txt"' || return 1
  fi
  check "Postfix listens on 127.0.0.1:$SMTP_PORT only" listens_only "$SMTP_PORT" "127.0.0.1:$SMTP_PORT" || return 1
  if [ -z "$ADDRESS" ]; then
    say '  skipped: owner lookup and no-login refusal (check.sh --address <you@your-domain> postfix)'
    return 0
  fi
  map=$(postconf -c "$PCDIR" -P 127.0.0.1:10587/inet/smtpd_sender_login_maps 2>/dev/null | sed 's/^[^=]*= //')
  check "$ADDRESS owns itself" eval 'postmap -c "$PCDIR" -q "$ADDRESS" "$map" | tr "," "\n" | sed "s/^ *//" | grep -qixF "$ADDRESS"' &&
    check 'mail without a login is refused (554 5.7.1 or 530 5.7.0)' no_login_refused
}

# postconf -M lines without the two overrides sender-check sets.
without_sender_check() {
  sed -E 's/ -o smtpd_sender_(login_maps|restrictions)=[^ ]*//g'
}

# -- optional steps -------------------------------------------------------------------------

# The value of a service override, empty when it is not set.
service_value() { # <svc>/<type>/<name>
  postconf -c "$PCDIR" -P "$1" 2>/dev/null | sed -n 's/^[^ ]* = //p'
}

# log-only, enforce, or off, from a service's sender restrictions.
sender_mode() { # <svc>/<type>
  case $(service_value "$1/smtpd_sender_restrictions") in
    warn_if_reject,reject_authenticated_sender_login_mismatch*) echo log-only ;;
    reject_authenticated_sender_login_mismatch*) echo enforce ;;
    *) echo off ;;
  esac
}

check_sender_check() {
  local map svc mode='' m
  map=$(sed -n 's/^[[:space:]]*-o smtpd_sender_login_maps=//p' "$D/postfix/master.cf.boomail")
  for svc in $SENDER_SERVICES; do
    check "$svc uses the owner map of 127.0.0.1:10587" eval '[ -n "$map" ] && [ "$(service_value "$svc/smtpd_sender_login_maps")" = "$map" ]' &&
      check "$svc checks the sender of logged-in users first" eval '[ "$(sender_mode "$svc")" != off ]' || return 1
    m=$(sender_mode "$svc")
    [ -z "$mode" ] || [ "$mode" = "$m" ] || { fail "587 and smtps differ: $mode and $m (run stage.sh sender-check again)"; return 1; }
    mode=$m
  done
  say "  mode: $mode"
  check 'the owner map regexp files are installed' test -s "$PCDIR/boomail-sender-self.regexp" -a -s "$PCDIR/boomail-sender-domain.regexp" &&
    check "the rollback record $SENDER_RECORD exists" test -s "$SENDER_RECORD" || return 1
  if [ -z "$ADDRESS" ]; then
    say '  skipped: owner lookup (check.sh --address <you@your-domain> sender-check)'
    return 0
  fi
  check "$ADDRESS owns itself on 587 and smtps" eval 'postmap -c "$PCDIR" -q "$ADDRESS" "$map" | tr "," "\n" | sed "s/^ *//" | grep -ixF "$ADDRESS" >/dev/null'
}

# Ask the running rspamd to scan a short message (nothing is delivered) and
# print its JSON answer.
rspamd_scan() { # <login or empty> <client ip> <from> [extra header line]
  printf 'From: <%s>\r\nTo: <postmaster@example.invalid>\r\nSubject: boomail check.sh\r\nMessage-ID: <check.sh@example.invalid>\r\n%s\r\nA test scan by boomail check.sh.\r\n' "$3" "${4:+$4$'\r\n'}" |
    rspamc -h "$RSPAMD_HOST" -j ${1:+--user "$1"} --ip "$2" --from "$3" --rcpt postmaster@example.invalid 2>&1
}

# Test a scan's JSON with a JavaScript expression over j (the answer).
scan_is() { # <json> <expression>
  printf '%s' "$1" | node -e '
    let j; try { j = JSON.parse(require("fs").readFileSync(0, "utf8")) } catch { process.exit(1) }
    j.symbols = j.symbols || {}
    process.exit(new Function("j", "return (" + process.argv[1] + ")")(j) ? 0 : 1)' "$2" 2>/dev/null ||
    { printf '  | %s\n' "$(printf '%s' "$1" | tr -d '\n' | cut -c1-400)"; return 1; }
}

CHECK_LOGIN=boomail-check@example.invalid

check_from_check() {
  local mode out
  check "$FROM_LUA is the release's" cmp -s "$FROM_LUA" "$D/rspamd/boomail-from.lua" &&
    check "$FROM_CONF sets the mode" eval 'grep -qE "^ *mode = \"(log-only|enforce)\";" "$FROM_CONF"' &&
    check 'rspamadm configdump shows the boomail_from section' eval 'rspamadm configdump boomail_from 2>/dev/null | grep -E "^mode = " >/dev/null' || return 1
  mode=$(rspamadm configdump boomail_from 2>/dev/null | sed -n 's/^mode = "\(.*\)";$/\1/p')
  say "  mode: $mode"
  if can_runuser; then
    check "$RSPAMD_USER can read $VALIAS" runuser -u "$RSPAMD_USER" -- test -r "$VALIAS" || return 1
  else
    say "  (skipped: the $RSPAMD_USER read test; run check.sh as root)"
  fi
  out=$(rspamd_scan "$CHECK_LOGIN" 192.0.2.1 someone-else@example.invalid)
  check "the running rspamd flags a From the login does not own ($mode)" \
    scan_is "$out" "j.symbols.BOOMAIL_FROM_NOT_OWNED && (j.symbols.BOOMAIL_FROM_NOT_OWNED.description || '').includes('($mode)')" || return 1
  if [ "$mode" = enforce ]; then
    check 'the running rspamd rejects it: From <addr> is not owned by <login>' \
      scan_is "$out" "j.action === 'reject' && /is not owned by/.test((j.messages || {}).smtp_message || '')" || return 1
  fi
  out=$(rspamd_scan "$CHECK_LOGIN" 192.0.2.1 "$CHECK_LOGIN")
  check 'the running rspamd lets a login send as itself' scan_is "$out" '!j.symbols.BOOMAIL_FROM_NOT_OWNED'
}

# The rules outbound mail runs (deploy/rspamd/settings.conf.boomail).
OUTBOUND_SYMBOLS="['BOOMAIL_FROM_NOT_OWNED', 'DKIM_SIGNED', 'ARC_SIGNED']"

check_outbound() {
  local out only="Object.keys(j.symbols).every(s => $OUTBOUND_SYMBOLS.includes(s)) && !j.score"
  check "$RSPAMD_SETTINGS has the boomail block" has_block "$RSPAMD_SETTINGS" &&
    check 'rspamadm configdump shows both outbound rules' eval 'rspamadm configdump settings 2>/dev/null | grep -c -e "^ *boomail_outbound_user {" -e "^ *boomail_outbound_local {" | grep -qx 2' || return 1
  out=$(rspamd_scan "$CHECK_LOGIN" 192.0.2.1 "$CHECK_LOGIN")
  check 'mail from a logged-in user is not spam-scored' scan_is "$out" "$only" || return 1
  out=$(rspamd_scan '' 127.0.0.1 "$CHECK_LOGIN")
  check 'mail from loopback is not spam-scored' scan_is "$out" "$only" || return 1
  out=$(rspamd_scan '' 192.0.2.1 "$CHECK_LOGIN")
  check 'inbound mail is still scored' scan_is "$out" "Object.keys(j.symbols).some(s => !$OUTBOUND_SYMBOLS.includes(s))"
}

# The user a Dovecot login service runs as, with references such as
# $SET:default_login_user resolved.
login_user_of() { # <service>
  local v
  v=$(doveconf -c "$DOVECOT_CONF" -h "service/$1/user" 2>/dev/null) || return 1
  case $v in '$SET:'*) v=$(doveconf -c "$DOVECOT_CONF" -h "${v#\$SET:}" 2>/dev/null) ;; esac
  printf '%s' "$v"
}

# Every *-login service in `doveconf -n` runs as imap-login's user (a service
# without a user line runs as default_login_user). Dovecot gives base_dir/login
# the group of the login services when it starts; a login service on another
# user leaves that directory unreachable for the rest, and every IMAP and POP3
# login fails.
login_users_agree() {
  local want def svc user bad=0
  def=$(doveconf -c "$DOVECOT_CONF" -h default_login_user 2>/dev/null)
  want=$(login_user_of imap-login) && [ -n "$want" ] || { say '  (doveconf gives no imap-login user)'; return 1; }
  while read -r svc user; do
    [ -n "$svc" ] || continue
    user=${user:-$def}
    [ "$user" = "$want" ] || { say "  ($svc runs as $user, imap-login as $want)"; bad=1; }
  done < <(doveconf -c "$DOVECOT_CONF" -n 2>/dev/null | awk '
    depth == 0 && $1 == "service" && $2 ~ /-login$/ && $3 == "{" { svc = $2; user = ""; depth = 1; next }
    depth > 0 {
      if (index($0, "{")) depth++
      if (index($0, "}")) { depth--; if (depth == 0) { print svc, user; next } }
      if (depth == 1 && $1 == "user" && $2 == "=") user = $3
    }')
  return $bad
}

# base_dir/login belongs to the login user's group.
login_dir_group() {
  local base dir user want got
  base=$(doveconf -c "$DOVECOT_CONF" -h base_dir 2>/dev/null) || return 1
  dir=$R${base%/}/login
  user=$(login_user_of imap-login) && want=$(id -gn "$user" 2>/dev/null) || { say "  (no group for login user ${user:-?})"; return 1; }
  got=$(stat -c %G "$dir" 2>/dev/null) || { say "  ($dir is missing)"; return 1; }
  [ "$got" = "$want" ] || { say "  ($dir has group $got; the login user $user has group $want)"; return 1; }
}

check_sieve() {
  check 'every Dovecot login service runs as the imap-login user' login_users_agree &&
    check "the login directory has the login user's group" login_dir_group &&
    check 'dovecot.conf has the boomail include' has_block "$DOVECOT_CONF" &&
    check 'doveconf parses the config' eval 'doveconf -c "$DOVECOT_CONF" -n >/dev/null' &&
    check 'protocols include sieve' eval 'doveconf -c "$DOVECOT_CONF" -h protocols | tr " " "\n" | grep -qx sieve' &&
    check 'user scripts live outside the Maildir' eval 'doveconf -c "$DOVECOT_CONF" -n | grep -qF "path = /var/spool/vmail/%{user | domain}/sieve/%{user | username}"' &&
    check 'every domain has a sieve directory' eval 'for d in "$VMAIL"/*/; do [ "$(basename "$d")" = sieve ] || [ -d "${d}sieve" ] || exit 1; done' &&
    check 'ManageSieve listens on 127.0.0.1:4190 only' listens_only 4190 127.0.0.1:4190
}

# Full-text search: the package and its plugin, the release's snippet, and the
# settings Dovecot reads. Reads the config only; it builds no index and runs no
# search. doveconf -n passes even when the plugin file is gone, but then every
# IMAP login and LMTP delivery fails ("Plugin 'fts_flatcurve' not found"), so
# the plugin file is checked on its own.
check_fts() {
  local plugins
  check 'dovecot-flatcurve is installed' check_flatcurve &&
    check 'the fts_flatcurve plugin is in mail_plugin_dir' eval 'test -f "$R$(doveconf -c "$DOVECOT_CONF" -h mail_plugin_dir 2>/dev/null)/lib21_fts_flatcurve_plugin.so"' &&
    check "$FTS_CONF is the release's" cmp -s "$FTS_CONF" "$D/dovecot/boomail.d/70-boomail-fts.conf" &&
    check 'dovecot.conf has the boomail include' has_block "$DOVECOT_CONF" &&
    check 'doveconf parses the config' eval 'doveconf -c "$DOVECOT_CONF" -n >/dev/null' || return 1
  plugins=$(doveconf -c "$DOVECOT_CONF" -h mail_plugins 2>/dev/null)
  check 'mail_plugins include fts and fts_flatcurve' eval 'printf "%s\n" "$plugins" | grep -qx "fts = yes" && printf "%s\n" "$plugins" | grep -qx "fts_flatcurve = yes"' &&
    check 'fts_autoindex is on' eval 'doveconf -c "$DOVECOT_CONF" -n 2>/dev/null | grep -qx "fts_autoindex = yes"' &&
    check 'flatcurve substring search is off (word starts only)' eval '! doveconf -c "$DOVECOT_CONF" -n 2>/dev/null | grep -qE "^ *substring_search = yes$"'
}

# Dovecot 2.4.1 crashes LMTP (signal 11) for a user whose compiled spam rule
# includes a boomail-safe script that was deleted since (with another
# ManageSieve client, say). Mail to that user stays in Postfix's queue. Lists
# such users and the fix. Reads only.
stale_safe_binaries() {
  local bin user domain bad=0
  for bin in "$VMAIL"/*/sieve/.boomail-bin/*/10-spam.svbin; do
    [ -f "$bin" ] || continue
    user=$(basename "$(dirname "$bin")"); domain=$(basename "$(dirname "$(dirname "$(dirname "$(dirname "$bin")")")")")
    if grep -qa personal "$bin" && [ ! -f "$VMAIL/$domain/sieve/$user/boomail-safe.sieve" ]; then
      say "  ($user@$domain: run rm -r $(dirname "$bin"))"
      bad=1
    fi
  done
  return $bad
}

# Safe senders: the release's rule and config, the site script built from
# the current list, and the running rspamd's DMARC header rule. It runs no
# delivery; RUNBOOK.md shows how to try one.
check_safe_senders() {
  local out
  check "$SPAM_RULE is the release's safe-senders rule" cmp -s "$SPAM_RULE" "$D/dovecot/sieve/10-spam-safe-senders.sieve" &&
    check "$SAFE_CONF is the release's" cmp -s "$SAFE_CONF" "$D/dovecot/boomail.d/65-boomail-safe-senders.conf" &&
    check 'doveconf parses the config' eval 'doveconf -c "$DOVECOT_CONF" -n >/dev/null' &&
    check 'include :global reads /etc/dovecot/sieve/global' eval 'doveconf -c "$DOVECOT_CONF" -n 2>/dev/null | grep -qxF "  path = /etc/dovecot/sieve/global"' &&
    check 'the spam rule is compiled per user' eval 'doveconf -c "$DOVECOT_CONF" -n 2>/dev/null | grep -qxF "  bin_path = /var/spool/vmail/%{user | domain}/sieve/.boomail-bin/%{user | username}"' &&
    check "$SAFE_SITE matches $SAFE_LIST (else run stage.sh safe-senders)" eval 'node "$D/safe-senders-site.js" "$SAFE_LIST" 2>/dev/null | cmp -s - "$SAFE_SITE"' &&
    check 'the site script and the rule are compiled' test -s "${SAFE_SITE%.sieve}.svbin" -a -s "${SPAM_RULE%.sieve}.svbin" &&
    check "$DMARC_LUA is the release's" cmp -s "$DMARC_LUA" "$D/rspamd/boomail-dmarc.lua" &&
    check "no user's compiled spam rule refers to a deleted boomail-safe script" stale_safe_binaries || return 1
  out=$(rspamd_scan '' 192.0.2.1 someone@example.invalid 'X-Boomail-DMARC: fail')
  check 'the running rspamd removes an X-Boomail-DMARC header the message brought' \
    scan_is "$out" "'X-Boomail-DMARC' in ((j.milter || {}).remove_headers || {})"
}

# The assistant: the secret, ai.json, the unit drop-in and the Apache stream.
# Reads only; it never prints the secret or calls the model provider.
ai_site_ok() {
  local out rc
  out=$(node "$D/ai-site.js" check "$AI_JSON" 2>&1)
  rc=$?
  printf '%s\n' "$out" | sed 's/^/  | /'
  [ "$rc" = 0 ] && [[ $out == 'ok: '* ]]
}
# The IP filter systemd applies to boomail now (the unit plus its drop-ins).
ip_filter() { systemctl show boomail -p "$1" --value 2>/dev/null; }
# Every word must be in the list systemd prints.
lists_all() { # <list> <word>...
  local list=" $1 " w; shift
  for w; do [[ $list == *" $w "* ]] || { printf '  (%s is not in: %s)\n' "$w" "$1"; return 1; }; done
}
# True for an address the AI drop-in denies (same ranges as stage.sh).
denied_ip() { # <address>
  local a b c d
  case ${1,,} in
    fc*|fd*|fe[89ab]*|ff*) return 0 ;;
    *:*) return 1 ;;
  esac
  IFS=. read -r a b c d <<< "$1"
  [[ $a =~ ^[0-9]+$ && $b =~ ^[0-9]+$ ]] || return 1
  [ "$a" = 10 ] || { [ "$a" = 172 ] && [ "$b" -ge 16 ] && [ "$b" -le 31 ]; } ||
    { [ "$a" = 192 ] && [ "$b" = 168 ]; } || { [ "$a" = 100 ] && [ "$b" -ge 64 ] && [ "$b" -le 127 ]; } ||
    { [ "$a" = 169 ] && [ "$b" = 254 ]; } || { [ "$a" -ge 224 ] && [ "$a" -le 239 ]; }
}
# Each resolver in /etc/resolv.conf is reachable: on loopback or public, or
# allowed by name (systemd prints a single address as /32 or /128).
resolvers_allowed() {
  local allow ns bad=0
  allow=" $(ip_filter IPAddressAllow) "
  [ -f "$RESOLV" ] || return 0
  for ns in $(awk '$1 == "nameserver" { sub(/%.*/, "", $2); print $2 }' "$RESOLV"); do
    denied_ip "$ns" || continue
    [[ $allow == *" $ns "* || $allow == *" $ns/32 "* || $allow == *" $ns/128 "* ]] ||
      { say "  (resolver $ns is blocked: run stage.sh ai)"; bad=1; }
  done
  return $bad
}
check_ai() {
  check "$SECRET is a file of at least 32 bytes" eval '[ -f "$SECRET" ] && [ "$(stat -c %s "$SECRET")" -ge 32 ]' &&
    check "$SECRET is boomail's, mode 600" eval '[ "$(stat -c %U "$SECRET")" = boomail ] && [ "$(stat -c %a "$SECRET")" = 600 ]' &&
    check "$AI_JSON is group boomail, mode 640" eval '[ -f "$AI_JSON" ] && [ "$(stat -c %G "$AI_JSON")" = boomail ] && [ "$(stat -c %a "$AI_JSON")" = 640 ]' &&
    check "$AI_JSON passes the site check (shared/ai-site.js)" ai_site_ok &&
    check "$AI_DROPIN is the release's" cmp -s "$AI_DROPIN" "$D/systemd/boomail-ai.conf" &&
    check 'systemd allows boomail loopback (IPAddressAllow)' eval 'lists_all "$(ip_filter IPAddressAllow)" 127.0.0.0/8 ::1/128' &&
    check 'systemd denies boomail the LAN, link-local and multicast, not everything (IPAddressDeny)' eval '
      deny=$(ip_filter IPAddressDeny)
      lists_all "$deny" 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 224.0.0.0/4 fc00::/7 &&
        ! lists_all "$deny" 0.0.0.0/0 >/dev/null' &&
    check 'boomail can reach every resolver in /etc/resolv.conf' resolvers_allowed &&
    check "$APACHE_D/boomail.conf streams /boomail/api/ai/chat" \
      grep -qE '^ProxyPass +"/boomail/api/ai/chat" "http://127\.0\.0\.1:3100/boomail/api/ai/chat" flushpackets=on' "$APACHE_D/boomail.conf" || return 1
  if ! can_runuser; then
    say '  (skipped: the read tests run as boomail; run check.sh as root)'
    return 0
  fi
  check 'boomail can read the secret' runuser -u boomail -- test -r "$SECRET" &&
    check 'boomail can read ai.json' runuser -u boomail -- test -r "$AI_JSON"
}

# The raised IMAP limit: the snippet and what Dovecot reads.
check_imap_limit() {
  local n
  n=$(sed -n 's/^ *mail_max_userip_connections = \([0-9]*\)$/\1/p' "$IMAP_LIMIT_CONF" 2>/dev/null)
  check "$IMAP_LIMIT_CONF sets a limit" test -n "$n" &&
    check 'doveconf parses the config' eval 'doveconf -c "$DOVECOT_CONF" -n >/dev/null' &&
    check "Dovecot reads mail_max_userip_connections = $n" eval 'doveconf -c "$DOVECOT_CONF" -n 2>/dev/null | grep -qxE " *mail_max_userip_connections = $n"'
}

include_line() { printf 'Include /etc/apache2/boomail/%s' "$1"; }

# Config files that include /etc/apache2/boomail/<file>: Apache's own list of
# loaded files, and the generated vhost files.
includers() { # <file>
  local f=$1 target=/etc/apache2/boomail/$1
  {
    if [ -f "$APACHE_D/$f" ]; then
      apache2ctl -t -D DUMP_INCLUDES 2>/dev/null | grep -qF "$target" && echo "apache2ctl -D DUMP_INCLUDES lists $target"
    fi
    grep -lsE "^[[:space:]]*Include(Optional)?[[:space:]]+\"?$target\"?[[:space:]]*$" \
      "$R"/var/www/*/etc/apache2.conf "$R"/etc/apache2/*.conf "$R"/etc/apache2/sites-enabled/* 2>/dev/null
  } | sort -u
}

check_apache() {
  check "$APACHE_D/boomail.conf is installed" test -s "$APACHE_D/boomail.conf" &&
    check 'apache2ctl configtest' eval 'apache2ctl configtest >/dev/null 2>&1' &&
    check 'boomail answers on http://127.0.0.1:3100/boomail/' http_ok http://127.0.0.1:3100/boomail/ || return 1
  local who host
  who=$(includers boomail.conf)
  if [ -n "$who" ]; then say "  included by:"; printf '%s\n' "$who" | sed 's/^/    /'
  else say "  no vhost includes it yet (add the generator line)"; fi
  if [ "${#CHECK_SITES[@]}" -eq 0 ]; then
    say '  no site checked over HTTPS (check.sh --site <host> apache)'
    return 0
  fi
  for host in "${CHECK_SITES[@]}"; do
    check "https://$host/boomail/ answers 200" http_ok "https://$host/boomail/" &&
      check "https://$host/boomail/ sends the security headers" eval 'curl -sI "https://$host/boomail/" | grep -qi "frame-ancestors '"'none'"'" && curl -sI "https://$host/boomail/" | grep -qi "nosniff"' &&
      check "https://$host/boomail/ refuses a 46 MB body (413)" eval '[ "$(head -c 46000000 /dev/zero | curl -s -o /dev/null -w "%{http_code}" -H "X-Boomail: 1" --data-binary @- "https://$host/boomail/api/auth/login")" = 413 ]' || return 1
  done
}

check_apache_cutover() {
  check "$APACHE_D/webmail.conf is installed" test -s "$APACHE_D/webmail.conf" &&
    check 'apache2ctl configtest' eval 'apache2ctl configtest >/dev/null 2>&1'
}

# -- commands -------------------------------------------------------------------------------

check_preflight() {
  check 'node is 20.19 or newer' check_node
  local a=$?
  check 'dovecot-managesieved is installed' check_managesieved || return 1
  return $a
}

check_main() {
  local steps=() s rc=0
  while [ $# -gt 0 ]; do
    case $1 in
      --address) ADDRESS=${2:-}; shift ;;
      --address=*) ADDRESS=${1#--address=} ;;
      --site|--site=*)
        local host
        if [ "$1" = --site ]; then host=${2:-}; shift; else host=${1#--site=}; fi
        [[ $host =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]+)?$ ]] || { printf 'check.sh: not a host name: %s\n' "$host" >&2; return 2; }
        CHECK_SITES+=("$host") ;;
      -h|--help) awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$CHECK_ME"; return 0 ;;
      -*) printf 'check.sh: unknown option: %s\n' "$1" >&2; return 2 ;;
      *)
        case " $STEPS $OPTIONAL " in *" $1 "*) ;; *) printf 'check.sh: unknown step: %s (steps: %s %s)\n' "$1" "$STEPS" "$OPTIONAL" >&2; return 2 ;; esac
        steps+=("$1") ;;
    esac
    shift
  done
  if [ "${#steps[@]}" -eq 0 ]; then
    step 'check preflight'; check_preflight || rc=1
    for s in $STEPS; do steps+=("$s"); done
  fi
  for s in "${steps[@]}"; do
    step "check $s"
    "check_${s//-/_}" || rc=1
  done
  echo
  if [ "$rc" = 0 ]; then say 'All checks passed.'; else say 'Some checks FAILED (see above).'; fi
  return $rc
}

set -u -o pipefail
check_main "$@"
