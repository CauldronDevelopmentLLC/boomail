#!/bin/bash
# Import SquirrelMail settings and filters into boomail. Run as root on the
# server, from the installed release:
#
#   /opt/boomail/current/deploy/import.sh --users-file <file> [--dry-run] [--force]
#
#   --users-file <file>  the addresses to import, one per line (# starts a comment).
#                        Your own file on the server; there is no default list.
#   --dry-run            read and check everything, write nothing. Do this first.
#   --force              replace prefs that boomail already has for a user.
#
# It runs the importer that ships in the release (tools/migrate/cli.js) with
# the server's Node and no npm:
#   --data-dir    /var/lib/squirrelmail/data          (read only)
#   --out         <boomail data dir>/users            from NUXT_DATA_DIR in
#                                                     /etc/boomail/boomail.env,
#                                                     default /var/lib/boomail
#   --owner       boomail                             owner of the prefs files
#   --sieve-dir   /var/spool/vmail                    Sieve scripts go to
#                                                     <domain>/sieve/<user>/
#   --sieve-owner 1000:1000                           the vmail user
# and logs everything to /root/boomail-backup/import-<date>.log.
#
# Settings take effect in boomail at once. Sieve filters run at delivery only
# after the cutover's LMTP step; until then SquirrelMail keeps applying its own.
#
# Testing only: BOOMAIL_STAGE_ROOT=<dir> puts every server path under <dir>
# and lets a non-root user run the script.

set -u -o pipefail

R=${BOOMAIL_STAGE_ROOT:-}
R=${R%/}
CURRENT=$R/opt/boomail/current
CLI=$CURRENT/tools/migrate/cli.js
ENVFILE=$R/etc/boomail/boomail.env
SM_DATA=$R/var/lib/squirrelmail/data
VMAIL=$R/var/spool/vmail
OWNER=boomail
SIEVE_OWNER=1000:1000
DEFAULT_DATA_DIR=/var/lib/boomail

die() { printf 'import.sh: %s\n' "$*" >&2; exit 1; }
usage() { awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$0"; }

# NUXT_DATA_DIR from boomail.env, read as text (the file is not sourced).
data_dir() {
  local v=''
  [ -f "$ENVFILE" ] && v=$(sed -n 's/^[[:space:]]*NUXT_DATA_DIR[[:space:]]*=[[:space:]]*//p' "$ENVFILE" | tail -1)
  v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}
  printf '%s' "${v:-$DEFAULT_DATA_DIR}"
}

main() {
  local users='' dry=0 force=0
  while [ $# -gt 0 ]; do
    case $1 in
      --users-file) users=${2:-}; [ -n "$users" ] || die '--users-file needs a file'; shift ;;
      --users-file=*) users=${1#--users-file=} ;;
      --dry-run) dry=1 ;;
      --force) force=1 ;;
      -h|--help) usage; return 0 ;;
      *) die "unknown option: $1 (try --help)" ;;
    esac
    shift
  done
  [ -n "$users" ] || die 'give --users-file <file>: the addresses to import, one per line'
  [ -f "$users" ] || die "no such file: $users"
  users=$(cd "$(dirname "$users")" && pwd)/$(basename "$users")

  [ -n "$R" ] || [ "$EUID" -eq 0 ] || die 'run this as root (su - or ssh as root)'
  [ -f "$CLI" ] || die "$CLI is missing: install a release that includes the importer"
  [ -d "$SM_DATA" ] || die "$SM_DATA is missing"
  command -v node >/dev/null || die 'node is not installed'

  local out
  out=$R$(data_dir)/users
  local args=(--data-dir "$SM_DATA" --users-file "$users" --out "$out"
    --owner "$OWNER" --sieve-dir "$VMAIL" --sieve-owner "$SIEVE_OWNER")
  [ "$dry" = 1 ] && args+=(--dry-run)
  [ "$force" = 1 ] && args+=(--force)

  local log
  log=$R/root/boomail-backup/import-$(date +%Y%m%d-%H%M%S).log
  mkdir -p "$(dirname "$log")" || die "cannot write $log"
  exec > >(tee -a "$log") 2>&1
  local tee_pid=$!
  trap 'exec >&- 2>&-; wait '"$tee_pid"' 2>/dev/null' EXIT

  printf 'import.sh (%s) log: %s\n' "$([ "$dry" = 1 ] && echo 'dry run: nothing is written' || echo 'writes prefs and Sieve scripts')" "$log"
  printf '+ node %s' "$CLI"; printf ' %q' "${args[@]}"; printf '\n'
  (cd "$CURRENT" && node "$CLI" "${args[@]}")
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    [ "$dry" = 1 ] && printf '\nDry run done. Read the summary above, then run again without --dry-run.\n' ||
      printf '\nImport done. Settings apply in boomail now; Sieve filters apply at delivery after the cutover LMTP step.\n'
  else
    printf '\nThe importer stopped with status %s. See the messages above and %s.\n' "$rc" "$log"
  fi
  return $rc
}

main "$@"
