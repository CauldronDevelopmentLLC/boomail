// Shared by the stage.sh and deploy.sh tests: stand-ins for system commands
// and a fake release tarball. Not a test file itself.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { importerFiles } from '../release.js'

export const DEPLOY = fileURLToPath(new URL('..', import.meta.url))
const REPO = path.dirname(path.resolve(DEPLOY))

// Stand-ins. $SHIM_STATE holds state files; $SHIM_FAIL lists forced failures.
export const SHIMS = {
  id: `if [ "$1" = -u ] && [ "$2" = boomail ]; then [ -f "$SHIM_STATE/user" ] && echo 990 || exit 1
elif [ "$1" = -gn ]; then echo "$2"   # in tests every user's primary group has the user's name
else exec /usr/bin/id "$@"; fi`,
  useradd: 'touch "$SHIM_STATE/user"',
  userdel: 'rm -f "$SHIM_STATE/user"',
  // A test cannot chown either: record the owner, and stat -c %U reports it.
  chown: `while [[ "$1" == -* ]]; do shift; done
o=\${1%%:*}; shift; for p; do echo "$o" > "$SHIM_STATE/owner$(printf '%s' "$p" | tr / _)"; done`,
  // A test cannot chgrp to boomail: record the group, and stat -c %G reports it.
  chgrp: `g=$1; shift; for p; do echo "$g" > "$SHIM_STATE/group$(printf '%s' "$p" | tr / _)"; done`,
  systemctl: `case "$1" in
  is-active|is-enabled) [ -f "$SHIM_STATE/active-\${@: -1}" ] ;;
  enable) [[ " $SHIM_FAIL " == *" systemctl-enable "* ]] && exit 1; touch "$SHIM_STATE/active-\${@: -1}" ;;
  disable) rm -f "$SHIM_STATE/active-\${@: -1}" ;;
  # show <unit> -p <IPAddressAllow|IPAddressDeny> --value: the unit, then its
  # drop-ins in order; an empty value clears the list; names expand as systemd prints them.
  show) key=; while [ $# -gt 0 ]; do [ "$1" = -p ] && key=$2; shift; done
    d="$BOOMAIL_STAGE_ROOT/etc/systemd/system"
    cat "$d/boomail.service" "$d"/boomail.service.d/*.conf 2>/dev/null | awk -v k="$key" '
      index($0, k "=") == 1 { v = substr($0, length(k) + 2); if (v == "") { n = 0; delete l } else { m = split(v, w, " "); for (i = 1; i <= m; i++) l[++n] = w[i] } }
      END { map["any"] = "0.0.0.0/0 ::/0"; map["localhost"] = "127.0.0.0/8 ::1/128"
            map["link-local"] = "169.254.0.0/16 fe80::/64"; map["multicast"] = "224.0.0.0/4 ff00::/8"
            s = ""; for (i = 1; i <= n; i++) { x = (l[i] in map) ? map[l[i]] : (l[i] ~ /\\// ? l[i] : l[i] (l[i] ~ /:/ ? "/128" : "/32")); s = s (s == "" ? "" : " ") x }
            print s }' ;;
  *) true ;;
esac`,
  postfix: `[ "\${@: -1}" = check ] && [[ " $SHIM_FAIL " == *" postfix-check "* ]] && { echo "postfix: fatal: bad master.cf" >&2; exit 1; }; true`,
  postconf: fs.readFileSync(new URL('./shims/postconf.sh', import.meta.url), 'utf8'),
  postmap: 'while [ $# -gt 0 ]; do [ "$1" = -q ] && { echo "$2"; exit 0; }; shift; done',
  doveconf: `f=/etc/dovecot/dovecot.conf; [ "$1" = -c ] && { f=$2; shift 2; }
inc=$(sed -n 's/^!include_try //p' "$f")
case "$1" in
  -n) [[ " $SHIM_FAIL " == *" doveconf "* ]] && { echo "doveconf: Fatal: Error in configuration file" >&2; exit 89; }
      cat "$f"; [ -n "$inc" ] && cat $inc 2>/dev/null; true ;;
  -h) case "$2" in
    protocols) if [ -n "$inc" ] && ls $inc >/dev/null 2>&1; then echo "imap pop3 sieve"; else echo "imap pop3"; fi ;;
    base_dir) echo /var/run/dovecot/ ;;
    mail_plugin_dir) echo /usr/lib/dovecot/modules ;;
    mail_plugins) cat "$f" $inc 2>/dev/null | awk '$0 == "mail_plugins {" { s = 1; next } s && $0 == "}" { s = 0 } s { sub(/^ */, ""); print }' ;;
    default_login_user) echo dovenull ;;
    service/*/*)
      svc=\${2#service/}; svc=\${svc%%/*}; key=\${2##*/}
      v=$(cat "$f" $inc 2>/dev/null | awk -v s="$svc" -v k="$key" '
        !inb && $1 == "service" && $2 == s && $3 == "{" { inb = 1; depth = 1; next }
        inb { if (index($0, "{")) depth++; if (index($0, "}")) { depth--; if (depth == 0) { inb = 0; next } }
              if (depth == 1 && $1 == k && $2 == "=") val = $3 }
        END { print val }')
      if [ -n "$v" ]; then echo "$v"; elif [ "$key" = user ]; then echo '$SET:default_login_user'; else echo login; fi ;;
  esac ;;
esac`,
  ss: `port=\${@: -1}; port=\${port##*:}; echo "LISTEN 0 100 127.0.0.1:$port 0.0.0.0:*"`,
  curl: `[[ " $SHIM_FAIL " == *" curl "* ]] && { echo 503; exit 0; }
for a; do [ "$a" = --data-binary ] && { cat > /dev/null; echo 413; exit 0; }; done
for a; do [ "$a" = -sI ] && { printf "HTTP/1.1 200 OK\\r\\nContent-Security-Policy: frame-ancestors 'none'; object-src 'none'\\r\\nX-Content-Type-Options: nosniff\\r\\n"; exit 0; }; done
echo 200`,
  apache2ctl: `if [ "$*" = "-t -D DUMP_INCLUDES" ]; then
  echo "Included configuration files:"
  for f in "$BOOMAIL_STAGE_ROOT"/var/www/*/etc/apache2.conf; do
    [ -f "$f" ] || continue
    echo "  (1) $f"
    sed -n 's/^[[:space:]]*Include[[:space:]]\\+\\(.*\\)$/    (2) \\1/p' "$f"
  done
  exit 0
fi
[[ " $SHIM_FAIL " == *" apache "* ]] && { echo "Syntax error" >&2; exit 1; }; echo "Syntax OK"`,
  rspamadm: fs.readFileSync(new URL('./shims/rspamadm.sh', import.meta.url), 'utf8'),
  rspamc: fs.readFileSync(new URL('./shims/rspamc.sh', import.meta.url), 'utf8'),
  // Every package is installed, unless $SHIM_FAIL names it (managesieve, flatcurve).
  'dpkg-query': `pkg=\${@: -1}
[[ " $SHIM_FAIL " == *" managesieve "* ]] && [ "$pkg" = dovecot-managesieved ] && exit 1
[[ " $SHIM_FAIL " == *" flatcurve "* ]] && [ "$pkg" = dovecot-flatcurve ] && exit 1
printf 'install ok installed'`,
  // Acting as another user: runs the command as the test user for boomail.
  runuser: `[ "$1" = -u ] || exit 2
user=$2; shift 2; [ "$1" = -- ] && shift
case $user in boomail|_rspamd) ;; *) echo "runuser: only boomail and _rspamd in tests" >&2; exit 1 ;; esac
exec "$@"`,
  stat: `if [ "$1" = -c ] && [ "$2" = %G ]; then
  f="$SHIM_STATE/group$(printf '%s' "$3" | tr / _)"
  [ -f "$f" ] && { cat "$f"; exit 0; }
fi
if [ "$1" = -c ] && [ "$2" = %U ]; then
  f="$SHIM_STATE/owner$(printf '%s' "$3" | tr / _)"
  [ -f "$f" ] && { cat "$f"; exit 0; }
fi
exec /usr/bin/stat "$@"`,
  // Remote access: run the command here, as the server would.
  ssh: `while [[ "$1" == -* ]]; do case "$1" in -p|-i|-o|-l|-F|-J) shift 2 ;; *) shift ;; esac; done
shift
exec bash -c "$*"`,
  rsync: `args=(); while [ $# -gt 0 ]; do case "$1" in -e) shift 2 ;; -*) shift ;; *) args+=("$1"); shift ;; esac; done
src=\${args[0]}; dst=\${args[1]#*:}
cp "$src" "$dst"`,
  journalctl: 'echo "boomail[1234]: Error: listen EADDRINUSE 127.0.0.1:3100"',
  // Compiles a Sieve script: writes <script>.svbin, or the second argument.
  sievec: `[[ " $SHIM_FAIL " == *" sievec "* ]] && { echo "sievec: error: $1: line 1: unknown command" >&2; exit 1; }
src=$1; out=\${2:-\${src%.sieve}.svbin}; printf 'compiled %s\\n' "$src" > "$out"`,
  // stage.sh fts must never install packages or build the index.
  apt: 'echo "apt must not run" >&2; exit 1',
  'apt-get': 'echo "apt-get must not run" >&2; exit 1',
  doveadm: 'echo "doveadm must not run" >&2; exit 1',
  // deploy.sh must never build.
  npm: 'echo "npm must not run" >&2; exit 1',
  npx: 'echo "npx must not run" >&2; exit 1'
}

// Write every stand-in to bin. Each records "name args" in $SHIM_STATE/calls.log.
export function writeShims(bin) {
  for (const [name, body] of Object.entries(SHIMS)) {
    const file = path.join(bin, name)
    fs.writeFileSync(file, `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "$SHIM_STATE/calls.log"\n${body}\n`, { mode: 0o755 })
  }
}

// A release tarball like the one deploy/release.js writes, holding this deploy/ directory.
export function makeRelease(tmp, outDir, short = 'abc1234') {
  const name = `boomail-${short}`
  const build = path.join(tmp, `build-${short}`)
  const stage = path.join(build, name)
  fs.mkdirSync(path.join(stage, '.output/server'), { recursive: true })
  fs.writeFileSync(path.join(stage, '.output/server/index.mjs'), 'export {}\n')
  fs.cpSync(DEPLOY, path.join(stage, 'deploy'), { recursive: true, filter: s => !s.includes(`${path.sep}test`) })
  // What deploy/ Node scripts import (shared/), as release.js ships it.
  for (const rel of importerFiles(REPO).filter(f => f.startsWith('shared/'))) {
    fs.mkdirSync(path.dirname(path.join(stage, rel)), { recursive: true })
    fs.copyFileSync(path.join(REPO, rel), path.join(stage, rel))
  }
  fs.writeFileSync(path.join(stage, 'VERSION'), `commit ${short}\nshort ${short}\nbase /boomail/\n`)
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `${name}.tar.gz`)
  const r = spawnSync('tar', ['-czf', file, '-C', build, name])
  if (r.status !== 0) throw new Error('tar failed')
  return file
}

// Every file and link under dir, with contents, for before/after comparisons.
export function snapshot(dir) {
  const out = {}
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name)
      if (e.isSymbolicLink()) out[r] = '-> ' + fs.readlinkSync(path.join(dir, r))
      else if (e.isDirectory()) { out[r + '/'] = ''; walk(r) } else if (e.isSocket()) out[r] = '(socket)'
      else out[r] = fs.readFileSync(path.join(dir, r), 'utf8')
    }
  }
  walk('')
  return out
}

// A fresh server tree under root, as the live config looks before staging.
export const MASTER = `smtp       inet  n       -       y       -       -       smtpd
smtps	  inet	n	-	n	-	-	smtpd
  -o syslog_name=postfix/smtps -o smtpd_tls_wrappermode=yes -o smtpd_sasl_auth_enable=yes
587	  inet	n	-	n	-	-	smtpd
  -o syslog_name=postfix/submission -o smtpd_tls_security_level=encrypt -o smtpd_sasl_auth_enable=yes
`
// As the live config has it: the login services run as dovecot, chrooted.
export const DOVECOT = 'dovecot_config_version = 2.4.1\nprotocols = imap pop3\n' +
  'service imap-login {\n  chroot = login\n  user = dovecot\n}\n' +
  'service pop3-login {\n  chroot = login\n  user = dovecot\n}\n'

export function makeTree(root) {
  const w = (p, text) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), text) }
  w('etc/postfix/master.cf', MASTER)
  w('etc/postfix/main.cf', 'myhostname = mail.example.com\nsmtpd_sender_restrictions = permit_mynetworks, reject_unknown_address\n')
  w('var/www/etc/postfix/valias.txt', 'alias@example.com test@example.com\n')
  w('var/www/etc/postfix/valias.txt.db', '')
  w('etc/rspamd/local.d/actions.conf', 'reject = null;\nadd_header = 6;\ngreylist = 4;\n')
  w('etc/dovecot/dovecot.conf', DOVECOT)
  w('var/www/etc/dovecot/passdb', 'test@example.com:{SHA512-CRYPT}$6$x$y:\n')
  w('var/spool/vmail/example.com/test/cur/.keep', '')
  w('var/spool/vmail/example.org/ann/cur/.keep', '')
  w('var/www/example.com/etc/apache2.conf', '<VirtualHost *:443>\n</VirtualHost>\n')
  w('var/www/example.org/etc/apache2.conf', '<VirtualHost *:443>\n</VirtualHost>\n')
}
