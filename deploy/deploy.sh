#!/bin/bash
# Install a built boomail release on a server over ssh. It never builds:
# run `npm run release` first.
#
#   deploy/deploy.sh [options] <server> [tarball]
#
#   <server>    an ssh destination, for example root@host.example or a host alias
#               from ~/.ssh/config. It must log in as root (stage.sh needs root).
#   [tarball]   a release from `npm run release`. Default: the newest
#               releases/boomail-*.tar.gz.
#
# What it does:
#   1. Reads the server's current version and whether boomail is set up and running.
#   2. Shows the server, the release and the current version.
#   3. Copies the tarball to /opt/boomail/releases/ with rsync over ssh (scp if
#      rsync is missing).
#   4. Unpacks it and runs the release's own `deploy/stage.sh release <tarball>`,
#      which switches /opt/boomail/current and restarts boomail if it was running.
#   5. Prints the old version, the new version, the rollback command, and the
#      check.sh command that verifies the result.
#
# deploy.sh runs no result checks: verifying is a separate step (check.sh).
# It never rolls back by itself.
#
# First install (boomail not set up on the server yet): it copies and unpacks
# the release, then prints the `stage.sh all` command to run, and exits 3.
# With --first it runs that command itself.
#
# Options:
#   --dry-run            print the ssh and rsync commands; contact nothing
#   --ssh-opts "<opts>"  extra ssh options, for example "-p 2222 -i ~/.ssh/key"
#   --first              first install: run `stage.sh all` on the server
#
# Testing only: BOOMAIL_DEPLOY_REMOTE_ROOT=<dir> puts every server path under
# <dir>, and BOOMAIL_RELEASES_DIR=<dir> picks where releases are found.

set -u -o pipefail

ME=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")
REPO=$(cd "$(dirname "$ME")/.." && pwd)
RELEASES=${BOOMAIL_RELEASES_DIR:-$REPO/releases}
RR=${BOOMAIL_DEPLOY_REMOTE_ROOT:-}
RR=${RR%/}
OPT=$RR/opt/boomail
UNIT=$RR/etc/systemd/system/boomail.service

DRY=0
FIRST=0
SSH_OPTS=''

say() { printf '%s\n' "$*"; }
die() { printf 'deploy.sh: %s\n' "$*" >&2; exit "${2:-1}"; }
# Quote one word for the remote shell, only when it needs it.
q() {
  if [[ $1 =~ ^[A-Za-z0-9_./:=@%+,-]+$ ]]; then printf '%s' "$1"
  else printf "'%s'" "${1//\'/\'\\\'\'}"; fi
}
# Quote a whole command line for printing as one ssh argument.
sq() { printf "'%s'" "${1//\'/\'\\\'\'}"; }
usage() { awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$ME"; }

# stage.sh on the server, with the test root when one is set.
stage_cmd() { # <stage.sh path> <args...>
  local s=$1; shift
  local out=''
  [ -n "$RR" ] && out="BOOMAIL_STAGE_ROOT=$(q "$RR") "
  out+=$(q "$s")
  local a
  for a in "$@"; do out+=" $(q "$a")"; done
  printf '%s' "$out"
}

# Run a shell command on the server. Prints it first. In a dry run, only prints.
remote() {
  local cmd=$1
  # shellcheck disable=SC2086
  printf '+ ssh %s%s %s\n' "${SSH_OPTS:+$SSH_OPTS }" "$SERVER" "$(sq "$cmd")"
  [ "$DRY" = 1 ] && return 0
  # shellcheck disable=SC2086
  ssh $SSH_OPTS "$SERVER" "$cmd"
}

# Like remote, but quiet: for reading state.
remote_read() {
  # shellcheck disable=SC2086
  ssh $SSH_OPTS "$SERVER" "$1"
}

copy() { # <local file> <remote dir>
  if command -v rsync >/dev/null 2>&1; then
    local rsh="ssh${SSH_OPTS:+ $SSH_OPTS}"
    printf '+ rsync -a -e %s %s %s\n' "$(q "$rsh")" "$(q "$1")" "$(q "$SERVER:$2/")"
    [ "$DRY" = 1 ] || rsync -a -e "$rsh" "$1" "$SERVER:$2/"
  else
    printf '+ scp %s%s %s\n' "${SSH_OPTS:+$SSH_OPTS }" "$(q "$1")" "$(q "$SERVER:$2/")"
    # shellcheck disable=SC2086
    [ "$DRY" = 1 ] || scp $SSH_OPTS "$1" "$SERVER:$2/"
  fi
}

main() {
  local args=()
  while [ $# -gt 0 ]; do
    case $1 in
      --dry-run) DRY=1 ;;
      --first) FIRST=1 ;;
      --ssh-opts) SSH_OPTS=${2:-}; shift ;;
      --ssh-opts=*) SSH_OPTS=${1#--ssh-opts=} ;;
      -h|--help) usage; return 0 ;;
      -*) die "unknown option: $1 (try --help)" ;;
      *) args+=("$1") ;;
    esac
    shift
  done
  [ "${#args[@]}" -ge 1 ] && [ "${#args[@]}" -le 2 ] || { usage >&2; return 1; }
  SERVER=${args[0]}
  local tarball=${args[1]:-}

  # 1. The release.
  if [ -z "$tarball" ]; then
    tarball=$(ls -t "$RELEASES"/boomail-*.tar.gz 2>/dev/null | head -1)
    [ -n "$tarball" ] || die "no release in $RELEASES. Run \"npm run release\" first."
    say "Release: $tarball (the newest)"
  else
    say "Release: $tarball"
  fi
  [ -f "$tarball" ] || die "no such file: $tarball"
  local file name
  file=$(basename "$tarball")
  name=${file%.tar.gz}
  [[ $name =~ ^boomail-[0-9a-f]{7,40}$ ]] || die "not a boomail release name: $file"
  local rel=$OPT/releases
  local remote_tar=$rel/$file

  # 2. The server's state.
  local state old='unknown' staged=0 running=0
  local state_cmd="sed -n 's/^short //p' $(q "$OPT/current/VERSION") 2>/dev/null; echo ---; "
  state_cmd+="[ -e $(q "$OPT/current/deploy/stage.sh") ] && [ -e $(q "$UNIT") ] && echo staged; "
  state_cmd+="systemctl is-active --quiet boomail && echo running; true"
  if [ "$DRY" = 1 ]; then
    printf '+ ssh %s%s %s\n' "${SSH_OPTS:+$SSH_OPTS }" "$SERVER" "$(sq "$state_cmd")"
    old='unknown (dry run)'
    staged=1
  else
    state=$(remote_read "$state_cmd") || die "cannot reach $SERVER over ssh"
    local short=${state%%---*}
    short=$(printf '%s' "$short" | tr -d '[:space:]')
    old=${short:+boomail-$short}
    old=${old:-none}
    [[ $state == *staged* ]] && staged=1
    [[ $state == *running* ]] && running=1
  fi
  [ "$FIRST" = 1 ] && staged=0

  say "Server:  $SERVER"
  say "Now:     $old$([ "$running" = 1 ] && echo ' (running)')"
  say "New:     $name"
  if [ "$old" = "$name" ] && [ "$staged" = 1 ]; then
    say "$SERVER already runs $name. Nothing to do."
    return 0
  fi

  # 3. Copy and unpack.
  remote "mkdir -p $(q "$rel")" || die "cannot create $rel on $SERVER"
  copy "$tarball" "$rel" || die "copy to $SERVER failed"
  remote "cd $(q "$rel") && { [ -d $(q "$name") ] || tar -xzf $(q "$file"); }" || die "unpack on $SERVER failed"

  local stage=$rel/$name/deploy/stage.sh
  if [ "$staged" != 1 ]; then
    if [ "$FIRST" != 1 ]; then
      say ''
      say "boomail is not set up on $SERVER yet. Run the first install on the server as root:"
      say "  $stage all $remote_tar"
      say "or run this again with --first."
      return 3
    fi
    remote "$(stage_cmd "$stage" all "$remote_tar")" || die "stage.sh all failed on $SERVER (see its output for the rollback command)"
  else
    remote "$(stage_cmd "$stage" release "$remote_tar")" || die "stage.sh release failed on $SERVER (see its output for the rollback command)"
  fi

  # 5. Result.
  say ''
  if [ "$DRY" = 1 ]; then say 'Dry run: nothing changed.'; return 0; fi
  say "Done.  Old: $old  New: $name"
  say "Rollback: ssh ${SSH_OPTS:+$SSH_OPTS }$SERVER $(sq "$(stage_cmd "$OPT/current/deploy/stage.sh" rollback release)")"
  say "Run check.sh to verify: ssh ${SSH_OPTS:+$SSH_OPTS }$SERVER $(sq "$(stage_cmd "$OPT/current/deploy/check.sh")")"
}

main "$@"
