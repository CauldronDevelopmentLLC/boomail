#!/bin/bash
# boomail staging, the mechanical steps of deploy/RUNBOOK.md. Run as root on
# the server from an unpacked release:
#
#   /opt/boomail/current/deploy/stage.sh [options] <command>
#
# Commands (the number is the RUNBOOK.md staging step):
#   all [tarball]       preflight, then every step below in order. Stops at the first failure.
#   backup              1  copy master.cf, dovecot.conf and passdb to /root/boomail-backup/staging
#   user                3  create the boomail system user and /opt/boomail, /etc/boomail
#   release <tarball>   4  unpack and switch /opt/boomail/current (deploy.sh runs this)
#   service             5  install and start boomail.service
#   passwd              6  let boomail write the Dovecot passdb (group boomail, g+w)
#   postfix             7  add the 127.0.0.1:10587 submission service to master.cf
#   sieve               8  turn on ManageSieve on 127.0.0.1:4190
#   apache              9  install /etc/apache2/boomail/boomail.conf (the /boomail/ proxy)
#   apache-cutover         cutover: install /etc/apache2/boomail/webmail.conf (not part of all)
#   sender-check [--log-only|--enforce]
#                          optional: envelope sender ownership on the public 587 and smtps
#                          services (not part of all; --log-only is the default)
#   from-check [--log-only|--enforce]
#                          optional: rspamd checks that a logged-in user owns the header From
#                          (not part of all; --log-only is the default)
#   outbound               optional: rspamd does not spam-score mail from logged-in users or
#                          from the server itself (not part of all)
#   fts                    optional: Dovecot full-text search with fts-flatcurve (not part of all;
#                          needs dovecot-flatcurve)
#   safe-senders           optional: mail from safe senders (each user's list and the site-wide
#                          /etc/boomail/safe-senders.txt) skips Spam unless DMARC fails (not part
#                          of all; after the cutover). Run it again after editing the list.
#   ai [--authserv-id <id>]
#                          the assistant (phase 4; not part of all): creates /etc/boomail/secret
#                          once (never replaced), installs /etc/boomail/ai.json when missing
#                          (checked first; an edited one stays) and the unit drop-in that lets
#                          boomail reach the model provider. Run it again after editing ai.json.
#   imap-limit [<n>]       optional: raise Dovecot's mail_max_userip_connections to <n>
#                          (default 20; Dovecot's own is 10). Only when staging shows the
#                          limit is hit (not part of all).
#   rollback <step>     undo one step
#
# Options:
#   --dry-run           print what would run and change nothing
#
# stage.sh applies changes and reports what it did. It runs no result checks:
# deploy/check.sh does that, read-only, as a separate step. It keeps only what
# makes applying a change safe:
#   - preconditions: root, a release in place, Node 20.19+, dovecot-managesieved
#     (dovecot-flatcurve for fts);
#   - config gates: postfix check before postfix reload, doveconf -n before
#     reloading Dovecot, apache2ctl configtest before reloading Apache,
#     rspamadm configtest before reloading rspamd, sievec before installing a Sieve
#     script. When a gate fails, nothing is reloaded:
#     the run stops, says the edited config is on disk but NOT loaded, and prints
#     the `stage.sh rollback <step>` command to run by hand;
#   - rollback apache refuses to remove a file a vhost still includes.
# Nothing rolls back by itself. Every step is safe to run twice. Appended
# blocks sit between "# boomail: begin" and "# boomail: end", so a rollback
# removes exactly that block. Every command is printed before it runs, and
# the output is logged to /root/boomail-backup/stage-<date>.log.
#
# dovecot-managesieved stays a manual install (apt install dovecot-managesieved),
# and so does dovecot-flatcurve for the fts step. stage.sh never runs apt.
#
# Testing only: BOOMAIL_STAGE_ROOT=<dir> puts every path under <dir> and
# lets a non-root user run the script. The deploy tests use it with
# stand-ins for systemctl, postfix and the rest on PATH.

set -u -o pipefail

ME=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")
D=$(dirname "$ME")                              # the release's deploy/ directory

R=${BOOMAIL_STAGE_ROOT:-}                       # path prefix, empty on the server
R=${R%/}
VMAIL_UID=1000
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
# The owner and mode passdb and its directory had before the passwd step.
# Outside the staging backup directory, so the passwd step can run on its own.
PASSWD_PERMS=$R/root/boomail-backup/passwd-perms.txt
PASSDB=$R/var/www/etc/dovecot/passdb
VMAIL=$R/var/spool/vmail
APACHE_D=$R/etc/apache2/boomail
# sender-check: the previous overrides of the public services, for the rollback.
SENDER_RECORD=$R/root/boomail-backup/sender-check-before.txt
SENDER_SERVICES='587/inet smtps/inet'
VALIAS=$R/var/www/etc/postfix/valias.txt
VALIAS_DB=$VALIAS.db
RSPAMD=$R/etc/rspamd
FROM_LUA=$RSPAMD/lua.local.d/boomail-from.lua
FROM_CONF=$RSPAMD/modules.local.d/boomail_from.conf
RSPAMD_SETTINGS=$RSPAMD/local.d/settings.conf
FTS_CONF=$BOOMAIL_D/70-boomail-fts.conf
LMTP_CONF=$BOOMAIL_D/60-boomail-lmtp-sieve.conf
SAFE_CONF=$BOOMAIL_D/65-boomail-safe-senders.conf
SAFE_LIST=$R/etc/boomail/safe-senders.txt
SIEVE_D=$R/etc/dovecot/sieve
SPAM_RULE=$SIEVE_D/before.d/10-spam.sieve
SAFE_GLOBAL=$SIEVE_D/global
SAFE_SITE=$SAFE_GLOBAL/boomail-safe-site.sieve
DMARC_LUA=$RSPAMD/lua.local.d/boomail-dmarc.lua
# ai: the key-encryption secret, the site file, the unit drop-in, and what
# they were before the first run (for the rollback).
SECRET=$R/etc/boomail/secret
AI_JSON=$R/etc/boomail/ai.json
AI_DROPIN_DIR=$R/etc/systemd/system/boomail.service.d
AI_DROPIN=$AI_DROPIN_DIR/50-boomail-ai.conf
AI_DNS=$AI_DROPIN_DIR/51-boomail-ai-dns.conf
RESOLV=$R/etc/resolv.conf
AI_RECORD=$R/root/boomail-backup/ai-before.txt
AI_INSTALLED=$R/root/boomail-backup/ai.json.installed
IMAP_LIMIT_CONF=$BOOMAIL_D/40-boomail-imap-limit.conf

STEPS='backup user release service passwd postfix sieve apache'
OPTIONAL='apache-cutover sender-check from-check outbound fts safe-senders ai imap-limit'

# -- output ---------------------------------------------------------------------------------

say() { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*"; return 1; }
die() { printf 'stage.sh: %s\n' "$*" >&2; exit 1; }
has_block() { [ -f "$1" ] && grep -qxF "$BEGIN" "$1"; }

# Print a command, then run it (unless --dry-run).
run() {
  printf '+ %s\n' "$*"
  [ "$DRY" = 1 ] || "$@"
}

# Print a description of a change made in shell code, then make it.
change() {
  local what=$1; shift
  printf '+ %s\n' "$what"
  [ "$DRY" = 1 ] || "$@"
}

# Append a marked block (stdin) to a file, once.
# Add the marked block. A block that is already there stays when it matches
# and is replaced when the release ships a different one.
append_block() {
  local file=$1 body
  body=$(cat)
  if has_block "$file"; then
    if [ "$(block_body "$file")" = "$body" ]; then say "  $file already has the boomail block"; return 0; fi
    change "replace the boomail block in $file" _remove_block "$file" || return 1
  fi
  change "append the boomail block to $file" eval '{ printf "\n%s\n%s\n%s\n" "$BEGIN" "$body" "$END"; } >> "$file"'
}

# The lines between the markers.
block_body() {
  awk -v b="$BEGIN" -v e="$END" '$0 == e { s = 0 } s { print } $0 == b { s = 1 }' "$1"
}

# Remove the marked block, and the blank line before it, keeping the file's inode and mode.
remove_block() {
  local file=$1
  has_block "$file" || { say "  $file has no boomail block"; return 0; }
  change "remove the boomail block from $file" _remove_block "$file"
}
_remove_block() {
  local file=$1 tmp
  tmp=$(mktemp)
  awk -v b="$BEGIN" -v e="$END" '
    $0 == b { skip = 1; if (blank) { blank = 0 } ; next }
    skip && $0 == e { skip = 0; next }
    skip { next }
    { if (blank) print ""; blank = ($0 == ""); if (!blank) print }
    END { if (blank) print "" }
  ' "$file" > "$tmp" && cat "$tmp" > "$file"
  local rc=$?
  rm -f "$tmp"
  return $rc
}

# install that also works in a test root (no -o/-g as non-root).
put() { # put <mode> <src> <dst> [owner[:group]]
  local mode=$1 src=$2 dst=$3 own=${4:-}
  run install -D -m "$mode" "$src" "$dst" || return 1
  [ -z "$own" ] || run chown "$own" "$dst"
}

need_current() {
  [ -e "$OPT/current/.output/server/index.mjs" ] || [ "$DRY" = 1 ] ||
    die "$OPT/current is missing or has no .output. Run: stage.sh release <tarball>"
}

# A step failed: stop, undo nothing, and say how to roll it back by hand.
# With a service name, the edited config is on disk but was never loaded.
stopped() { # <step> [service whose config is on disk but not loaded]
  printf '\nSTOPPED at step "%s". Nothing was undone.\n' "$1"
  if [ -n "${2:-}" ]; then
    printf 'The edited %s config is on disk but NOT loaded. Roll it back before anything\n' "$2"
    printf 'restarts or reloads %s:\n' "$2"
  else
    printf 'To undo this step:\n'
  fi
  printf '  %s%s rollback %s\n' "${R:+BOOMAIL_STAGE_ROOT=$R }" "$ME" "$1"
}

# -- preflight ------------------------------------------------------------------------------

# Preconditions: they stop a step before it starts. They are not result checks.
need_node() {
  local v major minor rest
  v=$(node --version 2>/dev/null) || { fail 'node is not installed'; return 1; }
  v=${v#v}; major=${v%%.*}; rest=${v#*.}; minor=${rest%%.*}
  [ "$major" -gt 20 ] || { [ "$major" -eq 20 ] && [ "$minor" -ge 19 ]; } ||
    { fail "node $v is too old; boomail needs 20.19 or newer"; return 1; }
}
need_managesieved() {
  [ "$(dpkg-query -W -f='${Status}' dovecot-managesieved 2>/dev/null)" = 'install ok installed' ] ||
    { fail 'dovecot-managesieved is not installed. Run "apt install dovecot-managesieved", then run this again.'; return 1; }
}

preflight() {
  step 'preflight'
  need_node || return 1
  need_managesieved || return 1
  say '  node and dovecot-managesieved are in place'
}

# -- 1 backup -------------------------------------------------------------------------------

do_backup() {
  step '1 backup'
  if [ -d "$BACKUP" ]; then
    say "  $BACKUP exists; it keeps the state from before the first change"
  else
    run mkdir -p "$BACKUP" || return 1
    run cp -a "$MASTER" "$DOVECOT_CONF" "$PASSDB" "$BACKUP/" || return 1
    change "postconf -M 587/inet smtps/inet > $BACKUP/postconf-M-public.txt" \
      eval 'postconf -c "$PCDIR" -M 587/inet smtps/inet > "$BACKUP/postconf-M-public.txt"' || return 1
  fi
}
rollback_backup() { say '  backup changes nothing; the backup stays in place'; }

# -- 3 user ---------------------------------------------------------------------------------

do_user() {
  step '3 user'
  if id -u boomail >/dev/null 2>&1; then
    say '  user boomail exists'
  else
    run useradd --system --home-dir /var/lib/boomail --no-create-home --shell /usr/sbin/nologin boomail || return 1
  fi
  run mkdir -p "$OPT/releases" "$R/etc/boomail" || return 1
}
rollback_user() {
  step 'rollback 3 user'
  if id -u boomail >/dev/null 2>&1; then run userdel boomail; fi
  run rmdir --ignore-fail-on-non-empty "$OPT/releases" "$OPT" "$R/etc/boomail" 2>/dev/null
  return 0
}

# -- 4 release (root half) ------------------------------------------------------------------

do_release() {
  local tarball=${1:-}
  step '4 release'
  [ -n "$tarball" ] || { fail 'release needs the path of boomail-<sha>.tar.gz'; return 1; }
  [ -f "$tarball" ] || [ "$DRY" = 1 ] || { fail "no such file: $tarball"; return 1; }
  local file name target
  file=$(basename "$tarball")
  name=${file%.tar.gz}
  [[ $name =~ ^boomail-[0-9a-f]{7,40}$ ]] || { fail "not a boomail release name: $file"; return 1; }
  target=$OPT/releases/$name

  # No checksum step: rsync and ssh check the transfer, and gzip checks its CRC on unpack.
  if [ -d "$target" ]; then
    say "  $target is already unpacked"
  else
    run mkdir -p "$OPT/releases" || return 1
    run tar -xzf "$tarball" -C "$OPT/releases" || return 1
  fi
  run chown -R root:root "$target" || return 1
  [ "$DRY" = 1 ] || [ -f "$target/.output/server/index.mjs" ] ||
    { fail "$target has no .output/server/index.mjs; not switching"; return 1; }

  local now=''
  [ -L "$OPT/current" ] && now=$(readlink "$OPT/current")
  if [ "$now" = "$target" ]; then
    say "  $OPT/current already points to $name"
  else
    if [ -n "$now" ]; then change "record $now in $OPT/previous" eval 'printf "%s\n" "$now" > "$OPT/previous"' || return 1; fi
    run ln -sfn "$target" "$OPT/current.new" || return 1
    run mv -T "$OPT/current.new" "$OPT/current" || return 1
    if [ "$DRY" != 1 ] && systemctl is-active --quiet boomail 2>/dev/null; then
      run systemctl restart boomail
    fi
  fi
}
rollback_release() {
  step 'rollback 4 release'
  if [ -s "$OPT/previous" ]; then
    local prev
    prev=$(cat "$OPT/previous")
    run ln -sfn "$prev" "$OPT/current.new" && run mv -T "$OPT/current.new" "$OPT/current"
  else
    run rm -f "$OPT/current"
  fi
  if [ "$DRY" != 1 ] && systemctl is-active --quiet boomail 2>/dev/null; then run systemctl restart boomail; fi
  return 0
}

# -- 5 service ------------------------------------------------------------------------------

do_service() {
  step '5 service'
  need_current
  put 0644 "$D/systemd/boomail.service" "$UNIT" || return 1
  if [ -f "$ENVFILE" ]; then
    say "  $ENVFILE exists; leaving it as it is"
  else
    put 0640 "$D/systemd/boomail.env.example" "$ENVFILE" root:boomail || return 1
  fi
  run systemctl daemon-reload || return 1
  run systemctl enable --now boomail || { stopped service; return 1; }
}
rollback_service() {
  step 'rollback 5 service'
  run systemctl disable --now boomail
  run rm -f "$UNIT"
  if [ -f "$ENVFILE" ] && cmp -s "$ENVFILE" "$D/systemd/boomail.env.example"; then
    run rm -f "$ENVFILE"
  elif [ -f "$ENVFILE" ]; then
    say "  keeping $ENVFILE: it has your edits"
  fi
  run systemctl daemon-reload
  return 0
}

# -- 6 passwd -------------------------------------------------------------------------------

# boomail changes passwords by writing passdb itself (lock file, temp file,
# atomic rename), so it needs to write the file and create files next to it.
do_passwd() {
  step '6 passwd'
  [ -d "$PASSDB_DIR" ] && [ -f "$PASSDB" ] || { fail "$PASSDB is missing; nothing to share"; return 1; }
  id -u boomail >/dev/null 2>&1 || [ "$DRY" = 1 ] || { fail 'user boomail is missing: run stage.sh user first'; return 1; }
  if [ -s "$PASSWD_PERMS" ]; then
    say "  $PASSWD_PERMS exists; it keeps the owner and mode from before the first run"
  else
    change "record the owner and mode of $PASSDB_DIR and $PASSDB in $PASSWD_PERMS" eval '
      mkdir -p "$(dirname "$PASSWD_PERMS")" &&
      { printf "dir %s\n" "$(stat -c "%u:%g %a" "$PASSDB_DIR")"; printf "file %s\n" "$(stat -c "%u:%g %a" "$PASSDB")"; } > "$PASSWD_PERMS"' || return 1
  fi
  # Group boomail, group-writable, and a directory without the sticky bit, so
  # boomail can create its lock and temp files and rename over passdb.
  run chgrp boomail "$PASSDB_DIR" "$PASSDB" || { stopped passwd; return 1; }
  run chmod g+rwx,-t "$PASSDB_DIR" || { stopped passwd; return 1; }
  run chmod g+rw "$PASSDB" || { stopped passwd; return 1; }
}
rollback_passwd() {
  step 'rollback 6 passwd'
  if [ ! -s "$PASSWD_PERMS" ]; then say "  no $PASSWD_PERMS: nothing to restore"; return 0; fi
  local kind owner mode target
  while read -r kind owner mode; do
    case $kind in dir) target=$PASSDB_DIR ;; file) target=$PASSDB ;; *) continue ;; esac
    run chown "$owner" "$target"
    run chmod "$mode" "$target"
  done < "$PASSWD_PERMS"
  run rm -f "$PASSWD_PERMS"
  return 0
}

# -- 7 postfix ------------------------------------------------------------------------------

do_postfix() {
  step '7 postfix'
  if ! has_block "$MASTER" && [ -n "$(postconf -c "$PCDIR" -M 127.0.0.1:10587/inet 2>/dev/null)" ]; then
    fail "$MASTER already has a 127.0.0.1:10587 service outside the boomail markers. Remove it by hand first."
    return 1
  fi
  put 0644 "$D/postfix/boomail-sender-self.regexp" "$PCDIR/boomail-sender-self.regexp" || return 1
  put 0644 "$D/postfix/boomail-sender-domain.regexp" "$PCDIR/boomail-sender-domain.regexp" || return 1
  append_block "$MASTER" < "$D/postfix/master.cf.boomail" || return 1
  # Reload only when the config check passes.
  if ! run postfix -c "$PCDIR" check; then stopped postfix Postfix; return 1; fi
  run postfix -c "$PCDIR" reload || { stopped postfix; return 1; }
}
rollback_postfix() {
  step 'rollback 7 postfix'
  remove_block "$MASTER"
  if [ -s "$SENDER_RECORD" ]; then
    say '  keeping the boomail-sender-*.regexp files: sender-check uses them (stage.sh rollback sender-check)'
  else
    run rm -f "$PCDIR/boomail-sender-self.regexp" "$PCDIR/boomail-sender-domain.regexp"
  fi
  run postfix -c "$PCDIR" check && run postfix -c "$PCDIR" reload
  return 0
}

# -- 8 sieve --------------------------------------------------------------------------------

do_sieve() {
  step '8 sieve'
  need_managesieved || return 1
  local d
  for d in "$VMAIL"/*/; do
    [ -d "$d" ] || continue
    d=${d%/}
    [ "$(basename "$d")" = sieve ] && continue
    if [ ! -d "$d/sieve" ]; then
      run mkdir -m 0700 "$d/sieve" || return 1
      run chown "$VMAIL_UID:$VMAIL_UID" "$d/sieve" || return 1
    fi
  done
  put 0644 "$D/dovecot/boomail.d/50-boomail-managesieve.conf" "$BOOMAIL_D/50-boomail-managesieve.conf" || return 1
  printf '!include_try %s/*.conf\n' "$BOOMAIL_D" | append_block "$DOVECOT_CONF" || return 1
  # Restart only when doveconf parses the config. A restart, not a reload:
  # Dovecot sets the login directory's group only when it starts.
  if ! change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null'; then
    stopped sieve Dovecot
    return 1
  fi
  say '  restarting Dovecot (not reloading): it sets the login directory group only at start'
  run systemctl restart dovecot || { stopped sieve; return 1; }
}
rollback_sieve() {
  step 'rollback 8 sieve'
  remove_block "$DOVECOT_CONF"
  run rm -f "$BOOMAIL_D/50-boomail-managesieve.conf"
  run rmdir --ignore-fail-on-non-empty "$BOOMAIL_D" 2>/dev/null
  local d
  for d in "$VMAIL"/*/sieve; do [ -d "$d" ] && run rmdir --ignore-fail-on-non-empty "$d"; done
  say '  restarting Dovecot (not reloading): it sets the login directory group only at start'
  change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null' &&
    run systemctl restart dovecot
  return 0
}

# -- 9 apache --------------------------------------------------------------------------------
#
# Two shared, host-agnostic files. Your vhost generator decides which sites
# include them; stage.sh never names a site.
#   /etc/apache2/boomail/boomail.conf   the /boomail/ proxy (staging)
#   /etc/apache2/boomail/webmail.conf   /webmail -> /boomail/, SquirrelMail at /webmail-old (cutover)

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

install_apache_file() { # <step name> <source> <file>
  local name=$1 src=$2 f=$3
  put 0644 "$src" "$APACHE_D/$f" || return 1
  # Reload only when the config test passes.
  if ! run apache2ctl configtest; then stopped "$name" Apache; return 1; fi
  run systemctl reload apache2 || { stopped "$name"; return 1; }
}

do_apache() {
  step '9 apache'
  install_apache_file apache "$D/apache/boomail-staging.conf" boomail.conf || return 1
  say ''
  say 'Your vhost generator: for each site that should serve /boomail/, add this line inside'
  say '<VirtualHost *:443>, after the Alias /webmail block, and regenerate:'
  say "  $(include_line boomail.conf)"
}
rollback_apache() { rollback_apache_file apache boomail.conf; }

do_apache_cutover() {
  step 'apache cutover'
  install_apache_file apache-cutover "$D/apache/boomail-webmail.conf" webmail.conf || return 1
  say ''
  say 'Your vhost generator: at a site'"'"'s cutover, add this line next to its boomail.conf line'
  say 'and regenerate. The generated Alias /webmail can stay: redirects run before aliases.'
  say "  $(include_line webmail.conf)"
}
rollback_apache_cutover() { rollback_apache_file apache-cutover webmail.conf; }

# Remove a shared file, but never while a vhost still includes it: Apache
# would then fail to start on the missing Include.
rollback_apache_file() { # <step name> <file>
  local name=$1 f=$2 who
  step "rollback $name"
  who=$(includers "$f")
  if [ -n "$who" ]; then
    fail "$APACHE_D/$f is still included:"
    printf '%s\n' "$who" | sed 's/^/    /'
    say "  Remove \"$(include_line "$f")\" from your vhost generator, regenerate, reload Apache,"
    say "  then run this rollback again."
    return 1
  fi
  run rm -f "$APACHE_D/$f"
  [ -d "$APACHE_D" ] && run rmdir --ignore-fail-on-non-empty "$APACHE_D"
  run apache2ctl configtest && run systemctl reload apache2
  return 0
}

# -- optional: sender ownership on the public submission services --------------------------
#
# 587 and smtps let any logged-in user send with any envelope sender, and
# OpenDKIM signs what they send. sender-check gives both services the owner
# map of 127.0.0.1:10587 (read from master.cf.boomail, so the two cannot
# drift) and puts the ownership check first in their sender restrictions,
# ahead of the restrictions they had (main.cf's smtpd_sender_restrictions,
# or their own override). reject_authenticated_sender_login_mismatch checks
# logged-in clients only, wherever they connect from, loopback included; a
# client that has not logged in is treated as before.
#   --log-only  warn_if_reject first: Postfix logs "reject_warning: ... not
#               owned by user ..." and refuses nothing
#   --enforce   refuses the sender: 553 5.7.1 ... Sender address rejected: not owned by user ...
# The first run records the services' previous overrides in $SENDER_RECORD;
# rollback puts exactly those back. postconf -P rewrites the two entries with
# one -o per line; postconf -M shows the same services as before.

SENDER_CHECK='reject_authenticated_sender_login_mismatch'

# --log-only or --enforce (default --log-only) -> log-only or enforce
parse_mode() {
  case ${1:-} in
    ''|--log-only) echo log-only ;;
    --enforce) echo enforce ;;
    *) fail "unknown option $1 (use --log-only or --enforce)"; return 1 ;;
  esac
  [ $# -le 1 ] || { fail "one option only: --log-only or --enforce"; return 1; }
}

# The owner map of the boomail submission service, from the release.
sender_login_map() {
  sed -n 's/^[[:space:]]*-o smtpd_sender_login_maps=//p' "$D/postfix/master.cf.boomail"
}

# The value of a service override, empty when it is not set.
service_value() { # <svc>/<type>/<name>
  postconf -c "$PCDIR" -P "$1" 2>/dev/null | sed -n 's/^[^ ]* = //p'
}

# A service's sender restrictions from before the first sender-check run:
# its own override if it had one, else main.cf's. Commas only, as one -o word.
sender_base() { # <svc>/<type>
  local key=$1/smtpd_sender_restrictions line state value
  if [ -s "$SENDER_RECORD" ]; then
    state=$(awk -F '\t' -v k="$key" '$1 == k { print $2; exit }' "$SENDER_RECORD")
    value=$(awk -F '\t' -v k="$key" '$1 == k { print $3; exit }' "$SENDER_RECORD")
  else
    value=$(service_value "$key")
    state=unset; [ -n "$value" ] && state=set
  fi
  [ "$state" = set ] || value=$(postconf -c "$PCDIR" -h smtpd_sender_restrictions 2>/dev/null)
  case $value in *'{'*) fail "$key uses { } in its restrictions; add the check by hand"; return 1 ;; esac
  printf '%s' "$value" | tr -s ', \t' ',,,' | sed 's/^,//; s/,$//'
}

do_sender_check() {
  local mode map svc key base value p
  mode=$(parse_mode "$@") || { echo "$mode"; return 1; }
  step "sender-check ($mode)"
  map=$(sender_login_map)
  [ -n "$map" ] || { fail "$D/postfix/master.cf.boomail has no smtpd_sender_login_maps line"; return 1; }
  for svc in $SENDER_SERVICES; do
    [ -n "$(postconf -c "$PCDIR" -M "$svc" 2>/dev/null)" ] || { fail "$MASTER has no $svc service"; return 1; }
  done
  [ -f "$VALIAS_DB" ] || [ "$DRY" = 1 ] || { fail "$VALIAS_DB is missing: the owner map needs it"; return 1; }
  if [ -s "$SENDER_RECORD" ]; then
    say "  $SENDER_RECORD exists; it keeps the overrides from before the first run"
  else
    change "record the 587 and smtps sender overrides in $SENDER_RECORD" eval '
      mkdir -p "$(dirname "$SENDER_RECORD")" &&
      for svc in $SENDER_SERVICES; do for p in smtpd_sender_login_maps smtpd_sender_restrictions; do
        value=$(service_value "$svc/$p")
        if [ -n "$value" ]; then printf "%s\tset\t%s\n" "$svc/$p" "$value"; else printf "%s\tunset\n" "$svc/$p"; fi
      done; done > "$SENDER_RECORD"' || return 1
  fi
  put 0644 "$D/postfix/boomail-sender-self.regexp" "$PCDIR/boomail-sender-self.regexp" || return 1
  put 0644 "$D/postfix/boomail-sender-domain.regexp" "$PCDIR/boomail-sender-domain.regexp" || return 1
  for svc in $SENDER_SERVICES; do
    base=$(sender_base "$svc") || { echo "$base"; stopped sender-check; return 1; }
    value=$SENDER_CHECK${base:+,$base}
    [ "$mode" = log-only ] && value=warn_if_reject,$value
    run postconf -c "$PCDIR" -P "$svc/smtpd_sender_login_maps=$map" || { stopped sender-check; return 1; }
    run postconf -c "$PCDIR" -P "$svc/smtpd_sender_restrictions=$value" || { stopped sender-check; return 1; }
  done
  # Reload only when the config check passes.
  if ! run postfix -c "$PCDIR" check; then stopped sender-check Postfix; return 1; fi
  run postfix -c "$PCDIR" reload || { stopped sender-check; return 1; }
  say ''
  if [ "$mode" = log-only ]; then
    say 'Log-only: nothing is refused. Who would be refused:'
    say "  grep 'reject_warning: .*not owned by user' /var/log/mail.log"
    say "Then: $ME sender-check --enforce"
  fi
  say "To undo: $ME rollback sender-check"
}
rollback_sender_check() {
  step 'rollback sender-check'
  if [ ! -s "$SENDER_RECORD" ]; then say "  no $SENDER_RECORD: nothing to restore"; return 0; fi
  local key state value
  while IFS=$'\t' read -r key state value; do
    [ -n "$key" ] || continue
    if [ "$state" = set ]; then run postconf -c "$PCDIR" -P "$key=$value"
    else run postconf -c "$PCDIR" -PX "$key"; fi
  done < "$SENDER_RECORD"
  run rm -f "$SENDER_RECORD"
  if has_block "$MASTER"; then
    say '  keeping the boomail-sender-*.regexp files: the 127.0.0.1:10587 service uses them'
  else
    run rm -f "$PCDIR/boomail-sender-self.regexp" "$PCDIR/boomail-sender-domain.regexp"
  fi
  run postfix -c "$PCDIR" check && run postfix -c "$PCDIR" reload
  return 0
}

# -- optional: rspamd checks the header From --------------------------------------------------
#
# deploy/rspamd/boomail-from.lua goes to /etc/rspamd/lua.local.d/ (rspamd
# loads every *.lua there) and its settings to
# /etc/rspamd/modules.local.d/boomail_from.conf (rspamd includes every *.conf
# there). The mode is the only setting that changes. Enforce rejects with
# rspamd's forced action, which works with "reject = null" in actions.conf:
# Postfix gets 554 5.7.1 From <addr> is not owned by <login>.

rspamd_reload() { # <step>
  # Reload only when the config test passes. A reload (SIGHUP) rereads every
  # file and replaces the workers; the milter never goes away.
  local old
  if ! run rspamadm configtest; then stopped "$1" rspamd; return 1; fi
  old=$(rspamd_workers)
  run systemctl reload rspamd || { stopped "$1"; return 1; }
  rspamd_wait_workers "$old"
}

# The scanning workers' pids, one per line.
rspamd_workers() { pgrep -f '^rspamd: normal' 2>/dev/null | sort; }

# After a reload the old workers finish their scans and new ones start a
# moment later; until then a scan still runs the old rules. Wait (up to 30 s)
# until none of the old workers is left and a new one runs.
rspamd_wait_workers() { # <old pids>
  local old=$1 now i
  [ "$DRY" = 1 ] || [ -z "$old" ] && return 0
  for i in $(seq 60); do
    now=$(rspamd_workers)
    if [ -n "$now" ] && [ -z "$(comm -12 <(printf '%s\n' "$old") <(printf '%s\n' "$now"))" ]; then
      say "  rspamd workers reloaded"
      return 0
    fi
    sleep 0.5
  done
  say "  warning: rspamd's workers had not reloaded after 30 s; run check.sh in a minute"
}

do_from_check() {
  local mode
  mode=$(parse_mode "$@") || { echo "$mode"; return 1; }
  step "from-check ($mode)"
  [ -d "$RSPAMD" ] || { fail "$RSPAMD is missing: is rspamd installed?"; return 1; }
  put 0644 "$D/rspamd/boomail-from.lua" "$FROM_LUA" || return 1
  local conf
  conf=$(printf '%s\n' '# boomail: the header From check (deploy/rspamd/boomail-from.lua).' \
    "# Written by stage.sh from-check; change it with stage.sh from-check --log-only|--enforce." \
    'boomail_from {' "  mode = \"$mode\";" "  valias = \"$VALIAS\";" '}')
  if [ -f "$FROM_CONF" ] && [ "$(cat "$FROM_CONF")" = "$conf" ]; then
    say "  $FROM_CONF already sets mode $mode"
  else
    change "write $FROM_CONF (mode $mode)" eval 'mkdir -p "$(dirname "$FROM_CONF")" && printf "%s\n" "$conf" > "$FROM_CONF"' || return 1
  fi
  rspamd_reload from-check || return 1
  say ''
  if [ "$mode" = log-only ]; then
    say 'Log-only: nothing is refused. Who would be refused:'
    say "  grep 'boomail_from: From' /var/log/rspamd/rspamd.log"
    say "Then: $ME from-check --enforce"
  fi
  say "To undo: $ME rollback from-check"
}
rollback_from_check() {
  step 'rollback from-check'
  run rm -f "$FROM_LUA" "$FROM_CONF"
  run rspamadm configtest && run systemctl reload rspamd
  return 0
}

# -- optional: no spam scoring for outbound mail ----------------------------------------------
#
# Postfix sends every message through rspamd, the ones users send too, and
# rspamd's add_header action marks a message "X-Spam: Yes" whoever sent it.
# The block from deploy/rspamd/settings.conf.boomail, added to
# /etc/rspamd/local.d/settings.conf, gives mail from a logged-in user and mail
# from loopback only the header From check and rspamd's own DKIM and ARC
# signing: no score, no X-Spam header, no greylist. Inbound mail is scored as
# before. The rest of an existing settings.conf stays as it is.

do_outbound() {
  step 'outbound'
  [ -d "$RSPAMD" ] || { fail "$RSPAMD is missing: is rspamd installed?"; return 1; }
  local name
  for name in boomail_outbound_user boomail_outbound_local; do
    if [ -f "$RSPAMD_SETTINGS" ] && sed "/^$BEGIN\$/,/^$END\$/d" "$RSPAMD_SETTINGS" | grep -qE "^[[:space:]]*\"?$name\"?[[:space:]]*\{"; then
      fail "$RSPAMD_SETTINGS already has a rule $name outside the boomail markers. Remove it by hand first."
      return 1
    fi
  done
  [ "$DRY" = 1 ] || mkdir -p "$(dirname "$RSPAMD_SETTINGS")" || return 1
  append_block "$RSPAMD_SETTINGS" < "$D/rspamd/settings.conf.boomail" || return 1
  rspamd_reload outbound || return 1
  say ''
  say "To undo: $ME rollback outbound"
}
rollback_outbound() {
  step 'rollback outbound'
  remove_block "$RSPAMD_SETTINGS"
  # A file that held only the block goes away with it.
  if [ -f "$RSPAMD_SETTINGS" ] && ! grep -q '[^[:space:]]' "$RSPAMD_SETTINGS"; then run rm -f "$RSPAMD_SETTINGS"; fi
  run rspamadm configtest && run systemctl reload rspamd
  return 0
}

# -- optional: full-text search ---------------------------------------------------------------
#
# deploy/dovecot/boomail.d/70-boomail-fts.conf turns on the fts and
# fts_flatcurve mail plugins: IMAP SEARCH BODY and TEXT read a Xapian index in
# each mailbox's directory instead of every message. The plugin comes from the
# dovecot-flatcurve package, which you install (its install restarts Dovecot).
# New mail is indexed as it arrives; this step does not index the mail that is
# already there (RUNBOOK.md says how, with doveadm index).

need_flatcurve() {
  [ "$(dpkg-query -W -f='${Status}' dovecot-flatcurve 2>/dev/null)" = 'install ok installed' ] ||
    { fail 'dovecot-flatcurve is not installed. Run "apt install dovecot-flatcurve", then run this again.'; return 1; }
}

do_fts() {
  step 'fts'
  need_flatcurve || return 1
  has_block "$DOVECOT_CONF" || [ "$DRY" = 1 ] ||
    { fail "$DOVECOT_CONF has no boomail include, so Dovecot would not read the snippet. Run stage.sh sieve first."; return 1; }
  put 0644 "$D/dovecot/boomail.d/70-boomail-fts.conf" "$FTS_CONF" || return 1
  # Reload only when doveconf parses the config.
  if ! change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null'; then
    stopped fts Dovecot
    return 1
  fi
  run systemctl reload dovecot || { stopped fts; return 1; }
  say ''
  say 'New mail is indexed as it arrives. Index the mail already there (RUNBOOK.md, "Full-text search (optional)"):'
  say "  doveadm index -u <you@your-domain> '*'     one user first"
  say "  doveadm index -A '*'                       then everyone"
  say "To undo: $ME rollback fts"
}
rollback_fts() {
  step 'rollback fts'
  run rm -f "$FTS_CONF"
  change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null' &&
    run systemctl reload dovecot
  say '  the index files stay in each mailbox directory (fts-flatcurve/); RUNBOOK.md says how to remove them'
  return 0
}

# -- optional: safe senders -------------------------------------------------------------------
#
# Mail rspamd marks "X-Spam: Yes" skips the Spam folder when its From is on
# the user's own list (the personal Sieve script "boomail-safe", which boomail
# writes) or on the site-wide list /etc/boomail/safe-senders.txt, unless
# rspamd found a DMARC failure. The user's own filters still run on it.
#   /etc/dovecot/sieve/before.d/10-spam.sieve      the rule, from dovecot/sieve/10-spam-safe-senders.sieve
#   /etc/dovecot/sieve/global/boomail-safe-site.sieve   the site list as Sieve (safe-senders-site.js)
#   /etc/dovecot/boomail.d/65-boomail-safe-senders.conf where include :global looks, and a
#                                                  per-user binary for the rule
#   /etc/rspamd/lua.local.d/boomail-dmarc.lua      adds X-Boomail-DMARC: fail on a DMARC failure
# Running it again after editing the list rewrites the site script; Dovecot
# reads the change at the next delivery.

# Compile a Sieve script to a scratch file first (the gate), then install it
# and compile it in place, as cutover step 4 does. The new file replaces the
# old one in one rename: Dovecot 2.4.1 crashes (signal 11) when a compiled
# rule refers to an included script that is missing, even for a moment.
install_sieve() { # <step> <source> <destination>
  local name=$1 src=$2 dst=$3 tmp
  if [ "$DRY" != 1 ] && [ -f "$dst" ] && cmp -s "$src" "$dst" && [ -s "${dst%.sieve}.svbin" ]; then
    say "  $dst is up to date"
    return 0
  fi
  tmp=$(mktemp -d) || return 1
  if ! run sievec "$src" "$tmp/check.svbin"; then
    rm -rf "$tmp"
    fail "sievec rejects $src; $dst is unchanged"
    stopped "$name"
    return 1
  fi
  rm -rf "$tmp"
  replace_sieve "$src" "$dst" || { stopped "$name"; return 1; }
}
replace_sieve() { # <source> <destination>
  run install -D -m 0644 "$1" "$2.new" && run mv -f "$2.new" "$2" &&
    run sievec "$2" && run chmod 0644 "${2%.sieve}.svbin"
}

do_safe_senders() {
  step 'safe-senders'
  if [ "$DRY" != 1 ]; then
    has_block "$DOVECOT_CONF" || { fail "$DOVECOT_CONF has no boomail include. Run stage.sh sieve first."; return 1; }
    [ -f "$LMTP_CONF" ] || { fail "$LMTP_CONF is missing: do cutover step 5 first (RUNBOOK.md)."; return 1; }
    [ -f "$SPAM_RULE" ] || { fail "$SPAM_RULE is missing: do cutover step 4 first (RUNBOOK.md)."; return 1; }
  fi
  [ -d "$RSPAMD" ] || { fail "$RSPAMD is missing: is rspamd installed?"; return 1; }

  # The site-wide list: created once, with comments only. Your edits stay.
  if [ -f "$SAFE_LIST" ]; then
    say "  $SAFE_LIST exists; using it"
  else
    put 0644 "$D/safe-senders.txt.example" "$SAFE_LIST" || return 1
  fi
  # The site script from the list. A bad line stops here, before any change.
  local tmp
  tmp=$(mktemp -d) || return 1
  if ! change "node $D/safe-senders-site.js $SAFE_LIST > (the site script)" \
    eval 'node "$D/safe-senders-site.js" "$SAFE_LIST" > "$tmp/boomail-safe-site.sieve"'; then
    rm -rf "$tmp"
    fail "fix the lines above in $SAFE_LIST, then run this again. Nothing was changed."
    return 1
  fi

  # Dovecot: where include :global looks, and a per-user binary for the rule.
  # Reload only when doveconf parses the config.
  put 0644 "$D/dovecot/boomail.d/65-boomail-safe-senders.conf" "$SAFE_CONF" || { rm -rf "$tmp"; return 1; }
  if ! change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null'; then
    rm -rf "$tmp"
    stopped safe-senders Dovecot
    return 1
  fi
  run systemctl reload dovecot || { rm -rf "$tmp"; stopped safe-senders; return 1; }

  # The site script, then the rule that includes it.
  install_sieve safe-senders "$tmp/boomail-safe-site.sieve" "$SAFE_SITE" || { rm -rf "$tmp"; return 1; }
  rm -rf "$tmp"
  install_sieve safe-senders "$D/dovecot/sieve/10-spam-safe-senders.sieve" "$SPAM_RULE" || return 1

  # rspamd: X-Boomail-DMARC: fail on a DMARC failure.
  put 0644 "$D/rspamd/boomail-dmarc.lua" "$DMARC_LUA" || return 1
  rspamd_reload safe-senders || return 1
  say ''
  say "The site-wide list is $SAFE_LIST. After a change, run this again:"
  say "  $ME safe-senders"
  say "To undo: $ME rollback safe-senders"
}
rollback_safe_senders() {
  step 'rollback safe-senders'
  # In this order: the plain spam rule, so nothing includes the lists any
  # more; then Dovecot stops using the per-user binaries; then they go, and
  # only then the site script (a compiled rule must never refer to a missing
  # script: see install_sieve).
  local plain=$D/dovecot/sieve/before.d/10-spam.sieve d
  if [ -f "$SPAM_RULE" ] && ! cmp -s "$SPAM_RULE" "$plain"; then replace_sieve "$plain" "$SPAM_RULE"; fi
  run rm -f "$SAFE_CONF"
  change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null' &&
    run systemctl reload dovecot
  for d in "$VMAIL"/*/sieve/.boomail-bin; do [ -d "$d" ] && run rm -rf "$d"; done
  run rm -f "$SAFE_SITE" "${SAFE_SITE%.sieve}.svbin"
  [ -d "$SAFE_GLOBAL" ] && run rmdir --ignore-fail-on-non-empty "$SAFE_GLOBAL"
  run rm -f "$DMARC_LUA"
  run rspamadm configtest && run systemctl reload rspamd
  if [ -f "$SAFE_LIST" ] && cmp -s "$SAFE_LIST" "$D/safe-senders.txt.example"; then
    run rm -f "$SAFE_LIST"
  elif [ -f "$SAFE_LIST" ]; then
    say "  keeping $SAFE_LIST: it has your list"
  fi
  say "  the users' own lists (boomail-safe Sieve scripts) stay; nothing includes them now"
  return 0
}

# -- the assistant (phase 4) ------------------------------------------------------------------
#
# Core reads two root-managed files when boomail starts (plan #ai-storage):
#   /etc/boomail/secret    32 random bytes; core derives the key that encrypts
#                          every saved AI key from it (boomail, 0600). Created
#                          once, never replaced: a new secret makes every saved
#                          key unreadable. Core accepts 32 bytes or more.
#   /etc/boomail/ai.json   the site models and settings (root:boomail, 0640),
#                          from deploy/ai.json.example with authservId filled in
#                          (--authserv-id, else Postfix's myhostname). Checked
#                          against shared/ai-site.js before it is installed, and
#                          on every run. Installed only when missing: an edited
#                          file stays.
# and the drop-in boomail.service.d/50-boomail-ai.conf, which turns the unit's
# loopback-only IP filter into "loopback and public addresses, no LAN or
# link-local" so boomail can reach the model provider (plus 51-boomail-ai-dns.conf
# when /etc/resolv.conf names a resolver in a denied range).
# The first run records what was there before in $AI_RECORD; rollback puts
# exactly that back, but never removes a secret that saved keys still need.

# A setting from boomail.env, or the default.
env_value() { # <name> <default>
  local v=''
  [ -f "$ENVFILE" ] && v=$(sed -n "s/^[[:space:]]*$1=//p" "$ENVFILE" | tail -n 1)
  printf '%s' "${v:-$2}"
}

# True for an address the AI drop-in denies (deploy/systemd/boomail-ai.conf):
# 10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16, 224/4, fc00::/7,
# fe80::/10, ff00::/8.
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

# The resolvers in /etc/resolv.conf that the AI drop-in would block, one per line.
blocked_resolvers() {
  local ns
  [ -f "$RESOLV" ] || return 0
  for ns in $(awk '$1 == "nameserver" { sub(/%.*/, "", $2); print $2 }' "$RESOLV"); do
    denied_ip "$ns" && echo "$ns"
  done | sort -u
}

# The DNS drop-in for those resolvers, or nothing when there are none.
dns_dropin() {
  local ips
  ips=$(blocked_resolvers | tr '\n' ' ')
  ips=${ips% }
  [ -n "$ips" ] || return 0
  printf '%s\n' '# boomail: written by stage.sh ai from /etc/resolv.conf. The resolvers there' \
    '# sit in a range 50-boomail-ai.conf denies; this allows exactly them. Run' \
    '# stage.sh ai again after /etc/resolv.conf changes.' \
    '[Service]' "IPAddressAllow=$ips"
}

# How many users have saved an AI key (<dataDir>/users/<address>/ai/key.enc).
saved_keys() {
  local dir n=0 f
  dir=$R$(env_value NUXT_DATA_DIR /var/lib/boomail)
  for f in "$dir"/users/*/ai/key.enc; do [ -f "$f" ] && n=$((n + 1)); done
  echo "$n"
}

do_ai() {
  local authserv='' given=0 changed=0 reload=0 tmp name want r dns
  while [ $# -gt 0 ]; do
    case $1 in
      --authserv-id) authserv=${2:-}; given=1; shift ;;
      --authserv-id=*) authserv=${1#--authserv-id=}; given=1 ;;
      *) fail "unknown option $1 (use --authserv-id <id>)"; return 1 ;;
    esac
    shift
  done
  step 'ai (the assistant)'
  id -u boomail >/dev/null 2>&1 || [ "$DRY" = 1 ] || { fail 'user boomail is missing: run stage.sh user first'; return 1; }
  [ -d "$R/etc/boomail" ] || [ "$DRY" = 1 ] || { fail "$R/etc/boomail is missing: run stage.sh user first"; return 1; }
  need_node || return 1
  [ -f "$D/ai-site.js" ] && [ -f "$D/../shared/ai-site.js" ] ||
    { fail "this release has no deploy/ai-site.js or shared/ai-site.js"; return 1; }
  # stage.sh manages the default paths only.
  for name in NUXT_AI_SECRET_FILE:/etc/boomail/secret NUXT_AI_SITE_FILE:/etc/boomail/ai.json; do
    want=${name#*:}; name=${name%%:*}
    [ "$(env_value "$name" "$want")" = "$want" ] ||
      { fail "$ENVFILE sets $name to another path; stage.sh ai manages $want only"; return 1; }
  done

  # Checks first: when one fails, nothing changes.
  if [ -e "$SECRET" ] && { [ ! -f "$SECRET" ] || [ "$(stat -c %s "$SECRET")" -lt 32 ]; }; then
    fail "$SECRET exists but is not a file of at least 32 bytes. stage.sh never replaces it (every saved AI key would become unreadable). Look at it by hand."
    return 1
  fi
  tmp=$(mktemp -d) || return 1
  if [ -f "$AI_JSON" ]; then
    [ "$given" = 0 ] || say "  $AI_JSON exists: --authserv-id is ignored; edit authservId in the file"
    if ! change "node $D/ai-site.js check $AI_JSON" eval 'node "$D/ai-site.js" check "$AI_JSON" | grep "^ok: "'; then
      rm -rf "$tmp"
      fail "fix $AI_JSON (see above), then run this again. Nothing was changed. While it is bad, boomail turns AI off for everyone."
      return 1
    fi
  else
    [ "$given" = 1 ] || authserv=$(postconf -c "$PCDIR" -h myhostname 2>/dev/null)
    if ! change "node $D/ai-site.js render $D/ai.json.example '$authserv' > (the new ai.json)" \
      eval 'node "$D/ai-site.js" render "$D/ai.json.example" "$authserv" > "$tmp/ai.json" && [ -s "$tmp/ai.json" ]'; then
      rm -rf "$tmp"
      fail "the ai.json to install fails the check (see above). Nothing was changed."
      return 1
    fi
  fi

  if [ -s "$AI_RECORD" ]; then
    say "  $AI_RECORD exists; it keeps the state from before the first run"
  else
    change "record the state of $SECRET and $AI_JSON in $AI_RECORD" eval '
      mkdir -p "$(dirname "$AI_RECORD")" &&
      { if [ -e "$SECRET" ]; then printf "secret %s\n" "$(stat -c "%u:%g %a" "$SECRET")"; else echo "secret created"; fi
        if [ -e "$AI_JSON" ]; then printf "ai.json %s\n" "$(stat -c "%u:%g %a" "$AI_JSON")"; else echo "ai.json created"; fi; } > "$AI_RECORD"' ||
      { rm -rf "$tmp"; return 1; }
  fi

  # The secret: written under a temp name with umask 077, then linked into
  # place, which fails rather than replace a file that appeared meanwhile.
  if [ -e "$SECRET" ]; then
    say "  $SECRET exists; it is never replaced"
  else
    change "create $SECRET (32 random bytes)" eval '
      ( umask 077 && head -c 32 /dev/urandom > "$SECRET.new" ) &&
      { ln "$SECRET.new" "$SECRET"; r=$?; rm -f "$SECRET.new"; [ "$r" = 0 ]; }' || { rm -rf "$tmp"; stopped ai; return 1; }
    [ "$DRY" = 1 ] || changed=1
  fi
  if [ "$DRY" = 1 ] || [ "$(stat -c %U "$SECRET")" != boomail ] || [ "$(stat -c %a "$SECRET")" != 600 ]; then
    { run chown boomail:boomail "$SECRET" && run chmod 0600 "$SECRET"; } || { rm -rf "$tmp"; stopped ai; return 1; }
    [ "$DRY" = 1 ] || changed=1
  fi

  # The site file: only when missing.
  if [ -f "$tmp/ai.json" ] || { [ "$DRY" = 1 ] && [ ! -f "$AI_JSON" ]; }; then
    { put 0640 "$tmp/ai.json" "$AI_JSON" && run install -D -m 0600 "$tmp/ai.json" "$AI_INSTALLED"; } ||
      { rm -rf "$tmp"; stopped ai; return 1; }
    [ "$DRY" = 1 ] || changed=1
  else
    say "  $AI_JSON exists; keeping it (your edits stay)"
  fi
  rm -rf "$tmp"
  if [ "$DRY" = 1 ] || [ "$(stat -c %G "$AI_JSON")" != boomail ] || [ "$(stat -c %a "$AI_JSON")" != 640 ]; then
    { run chgrp boomail "$AI_JSON" && run chmod 0640 "$AI_JSON"; } || { stopped ai; return 1; }
    [ "$DRY" = 1 ] || changed=1
  fi

  # The unit drop-in.
  if [ -f "$AI_DROPIN" ] && cmp -s "$D/systemd/boomail-ai.conf" "$AI_DROPIN"; then
    say "  $AI_DROPIN is up to date"
  else
    put 0644 "$D/systemd/boomail-ai.conf" "$AI_DROPIN" || { stopped ai; return 1; }
    [ "$DRY" = 1 ] || changed=1
    reload=1
  fi
  # A resolver in a denied range: allow exactly that address.
  dns=$(dns_dropin)
  if [ -n "$dns" ]; then
    if [ -f "$AI_DNS" ] && [ "$(cat "$AI_DNS")" = "$dns" ]; then
      say "  $AI_DNS is up to date"
    else
      change "write $AI_DNS (allow the resolvers $(blocked_resolvers | tr '\n' ' '))" \
        eval 'mkdir -p "$AI_DROPIN_DIR" && printf "%s\n" "$dns" > "$AI_DNS" && chmod 0644 "$AI_DNS"' || { stopped ai; return 1; }
      [ "$DRY" = 1 ] || changed=1
      reload=1
    fi
  elif [ -f "$AI_DNS" ]; then
    run rm -f "$AI_DNS" || { stopped ai; return 1; }
    [ "$DRY" = 1 ] || changed=1
    reload=1
  fi
  if [ "$reload" = 1 ]; then run systemctl daemon-reload || { stopped ai; return 1; }; fi

  # boomail reads all three at start.
  if [ "$changed" = 1 ] && [ "$DRY" != 1 ] && systemctl is-active --quiet boomail 2>/dev/null; then
    run systemctl restart boomail || { stopped ai; return 1; }
  fi
  say ''
  [ "$DRY" = 1 ] || say "$(node "$D/ai-site.js" check "$AI_JSON")"
  say "After editing $AI_JSON, run this again (it checks the file), then: systemctl restart boomail"
  say "AI off for everyone: set \"enabled\": false in $AI_JSON, then the same (RUNBOOK.md)."
  say "Never delete or replace $SECRET: every saved AI key would become unreadable."
  say "To undo: $ME rollback ai"
}
rollback_ai() {
  step 'rollback ai'
  local kind state mode n
  run rm -f "$AI_DROPIN" "$AI_DNS"
  [ -d "$AI_DROPIN_DIR" ] && run rmdir --ignore-fail-on-non-empty "$AI_DROPIN_DIR"
  run systemctl daemon-reload
  if [ ! -s "$AI_RECORD" ]; then
    say "  no $AI_RECORD: $SECRET and $AI_JSON stay as they are"
  else
    while read -r kind state mode; do
      case $kind in
        ai.json)
          if [ "$state" != created ]; then
            [ -f "$AI_JSON" ] && { run chown "$state" "$AI_JSON"; run chmod "$mode" "$AI_JSON"; }
          elif [ -f "$AI_JSON" ] && [ -f "$AI_INSTALLED" ] && cmp -s "$AI_JSON" "$AI_INSTALLED"; then
            run rm -f "$AI_JSON"
          elif [ -f "$AI_JSON" ]; then
            say "  keeping $AI_JSON: it has your edits. Without the drop-in boomail cannot reach the provider:"
            say "  set \"enabled\": false in it, or remove it, then systemctl restart boomail"
          fi ;;
        secret)
          if [ "$state" != created ]; then
            [ -f "$SECRET" ] && { run chown "$state" "$SECRET"; run chmod "$mode" "$SECRET"; }
          elif [ -f "$SECRET" ]; then
            n=$(saved_keys)
            if [ "$n" -gt 0 ]; then
              say "  keeping $SECRET: $n saved AI key(s) need it. Removing it makes them unreadable (RUNBOOK.md)."
            else
              run rm -f "$SECRET"
            fi
          fi ;;
      esac
    done < "$AI_RECORD"
    run rm -f "$AI_RECORD" "$AI_INSTALLED"
  fi
  if [ "$DRY" != 1 ] && systemctl is-active --quiet boomail 2>/dev/null; then run systemctl restart boomail; fi
  return 0
}

# -- optional: the per-user IMAP connection limit ---------------------------------------------
#
# Dovecot allows 10 IMAP connections per user and client IP. Every boomail
# connection comes from 127.0.0.1, so a user's boomail tabs and the assistant's
# tools share those 10. When staging shows the limit is hit (Dovecot logs
# "Maximum number of connections from user+IP exceeded"), this writes
# /etc/dovecot/boomail.d/40-boomail-imap-limit.conf with a higher limit.

do_imap_limit() {
  local n=${1:-20} conf
  [ $# -le 1 ] || { fail 'one value only: stage.sh imap-limit [<n>]'; return 1; }
  [[ $n =~ ^[0-9]+$ ]] && [ "$n" -ge 10 ] && [ "$n" -le 100 ] ||
    { fail "not a limit: $n (a number from 10 to 100; the default is 20)"; return 1; }
  step "imap-limit ($n per user and IP)"
  has_block "$DOVECOT_CONF" || [ "$DRY" = 1 ] ||
    { fail "$DOVECOT_CONF has no boomail include, so Dovecot would not read the snippet. Run stage.sh sieve first."; return 1; }
  conf=$(printf '%s\n' '# boomail: the per-user IMAP connection limit (Dovecot'"'"'s default is 10).' \
    '# Written by stage.sh imap-limit; change it with stage.sh imap-limit <n>,' \
    '# remove it with stage.sh rollback imap-limit.' \
    'protocol imap {' "  mail_max_userip_connections = $n" '}')
  if [ -f "$IMAP_LIMIT_CONF" ] && [ "$(cat "$IMAP_LIMIT_CONF")" = "$conf" ]; then
    say "  $IMAP_LIMIT_CONF already sets $n"
  else
    change "write $IMAP_LIMIT_CONF (limit $n)" eval 'mkdir -p "$BOOMAIL_D" && printf "%s\n" "$conf" > "$IMAP_LIMIT_CONF"' || return 1
  fi
  # Reload only when doveconf parses the config. New IMAP logins get the limit.
  if ! change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null'; then
    stopped imap-limit Dovecot
    return 1
  fi
  run systemctl reload dovecot || { stopped imap-limit; return 1; }
  say ''
  say "To undo: $ME rollback imap-limit"
}
rollback_imap_limit() {
  step 'rollback imap-limit'
  run rm -f "$IMAP_LIMIT_CONF"
  change "doveconf -c $DOVECOT_CONF -n (parse check)" eval 'doveconf -c "$DOVECOT_CONF" -n > /dev/null' &&
    run systemctl reload dovecot
  return 0
}

# -- commands -------------------------------------------------------------------------------

do_all() {
  local tarball=${1:-}
  preflight || return 1
  do_backup || return 1
  do_user || return 1
  if [ -n "$tarball" ]; then do_release "$tarball" || return 1
  else need_current; say "  using $(readlink "$OPT/current" 2>/dev/null || echo "$OPT/current")"; fi
  do_service || return 1
  do_passwd || return 1
  do_postfix || return 1
  do_sieve || return 1
  do_apache || return 1
  step 'done'
  say 'Staging steps 1 and 3 to 9 are applied. Add the generator line, then run check.sh (RUNBOOK.md).'
}

usage() { awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$ME"; }

main() {
  local args=()
  while [ $# -gt 0 ]; do
    case $1 in
      --dry-run) DRY=1 ;;
      -h|--help) usage; return 0 ;;
      *) args+=("$1") ;;
    esac
    shift
  done
  set -- "${args[@]+"${args[@]}"}"
  local cmd=${1:-}
  [ -n "$cmd" ] || { usage; return 1; }
  shift

  if [ "$DRY" != 1 ] && [ -z "$R" ] && [ "$EUID" -ne 0 ]; then die 'run this as root (or with --dry-run)'; fi

  if [ "$DRY" != 1 ]; then
    local log
    log=$R/root/boomail-backup/stage-$(date +%Y%m%d-%H%M%S).log
    mkdir -p "$(dirname "$log")" || die "cannot write $log"
    exec > >(tee -a "$log") 2>&1
    TEE_PID=$!
    trap 'exec >&- 2>&-; wait "$TEE_PID" 2>/dev/null' EXIT
    say "stage.sh $cmd $* (log: $log)"
  else
    say "stage.sh $cmd $* (dry run: nothing changes)"
  fi

  case $cmd in
    all) do_all "$@" ;;
    backup|user|service|passwd|postfix|sieve|apache|apache-cutover|outbound|fts|safe-senders) "do_${cmd//-/_}" ;;
    sender-check|from-check|ai|imap-limit) "do_${cmd//-/_}" "$@" ;;
    release) do_release "$@" ;;
    check) die 'checks moved to check.sh: run '"$D"'/check.sh [step...]' ;;
    rollback)
      local s=${1:-}
      case " $STEPS $OPTIONAL " in *" $s "*) ;; *) die "rollback needs a step: $STEPS $OPTIONAL";; esac
      "rollback_${s//-/_}" ;;
    *) die "unknown command: $cmd (try --help)" ;;
  esac
}

main "$@"
