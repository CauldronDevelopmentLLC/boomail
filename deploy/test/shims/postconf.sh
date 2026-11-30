# Stand-in for postconf: reads and edits <config dir>/master.cf and main.cf
# the way the real one does, for the options stage.sh and check.sh use:
#   -M <svc/type>...            each service entry on one line
#   -P <svc/type>               every -o override of the service, "svc/type/name = value"
#   -P <svc/type/name>...       one override each (nothing when unset)
#   -P <svc/type/name=value>... set an override (the entry is rewritten, one -o per line)
#   -PX <svc/type/name>...      remove an override
#   -h <name>                   the main.cf value (empty when unset)
dir=/etc/postfix
[ "$1" = -c ] && { dir=$2; shift 2; }
m="$dir/master.cf"
op=$1; shift

# Print each entry of master.cf as one line: "<line number> <fields...>".
entries() {
  awk '
    /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
    /^[[:space:]]/ { if (n) { line[n] = line[n] " " $0 }; next }
    { n++; start[n] = NR; line[n] = $0 }
    END { for (i = 1; i <= n; i++) { s = line[i]; gsub(/[[:space:]]+/, " ", s); print start[i] "\t" s } }
  ' "$m"
}
entry() { # <svc/type>: "<line>\t<fields>"
  local name=${1%%/*} type=${1#*/}
  entries | awk -F '\t' -v n="$name" -v t="$type" '{ split($2, f, " "); if (f[1] == n && f[2] == t) print }'
}
overrides() { # <fields>: "name=value" per line
  printf '%s\n' "$1" | awk '{ for (i = 9; i <= NF; i++) if ($i == "-o" && i < NF) { i++; print $i } }'
}
rewrite() { # <svc/type> <name> <value or empty to remove>
  local e start fields head list
  e=$(entry "$1") || return 1
  [ -n "$e" ] || { echo "postconf: warning: unmatched request: \"$1\"" >&2; return 0; }
  start=${e%%$'\t'*}; fields=${e#*$'\t'}
  head=$(printf '%s\n' "$fields" | awk '{ printf "%-10s %-5s %-7s %-7s %-7s %-7s %-7s %s", $1, $2, $3, $4, $5, $6, $7, $8 }')
  list=$(overrides "$fields" | awk -F= -v k="$2" -v v="$3" '
    $1 == k { if (v != "") print k "=" v; done = 1; next } { print }
    END { if (!done && v != "") print k "=" v }')
  awk -v s="$start" -v head="$head" -v list="$list" '
    NR == s { print head; n = split(list, l, "\n"); for (i = 1; i <= n; i++) if (l[i] != "") print "    -o " l[i]; skip = 1; next }
    skip && /^[[:space:]]/ && !/^[[:space:]]*#/ { next }
    { skip = 0; print }
  ' "$m" > "$m.tmp" && cat "$m.tmp" > "$m" && rm -f "$m.tmp"
}

case $op in
  -M)
    for s; do e=$(entry "$s"); [ -n "$e" ] && printf '%s\n' "${e#*$'\t'}"; done ;;
  -P)
    for s; do
      case $s in
        */*/*=*) k=${s%%=*}; rewrite "${k%/*}" "${k##*/}" "${s#*=}" ;;
        */*/*) e=$(entry "${s%/*}"); [ -n "$e" ] || continue
               overrides "${e#*$'\t'}" | awk -F= -v k="${s##*/}" -v p="${s%/*}" '$1 == k { print p "/" $0 }' | sed 's/=/ = /' ;;
        */*) e=$(entry "$s"); [ -n "$e" ] || continue
             overrides "${e#*$'\t'}" | awk -v p="$s" '{ print p "/" $0 }' | sed 's/=/ = /' ;;
      esac
    done ;;
  -PX)
    for s; do rewrite "${s%/*}" "${s##*/}" ''; done ;;
  -h)
    sed -n "s/^$1[[:space:]]*=[[:space:]]*//p" "$dir/main.cf" ;;
esac
true
