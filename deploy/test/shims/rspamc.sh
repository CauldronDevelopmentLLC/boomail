# Stand-in for rspamc -j: answers a scan the way the running rspamd would with
# the files on disk loaded. BOOMAIL_FROM_NOT_OWNED when a login sends with a
# From that is not its own; MIME_GOOD (a scoring rule) unless the outbound
# settings cover the message (a login, or a loopback IP).
# With boomail-dmarc.lua installed, an X-Boomail-DMARC header in the message
# comes back as a milter remove_headers entry.
r=$BOOMAIL_STAGE_ROOT/etc/rspamd
user='' ip=''
while [ $# -gt 0 ]; do
  case $1 in --user) user=$2; shift ;; --ip|-i) ip=$2; shift ;; -h|--from|--rcpt) shift ;; esac
  shift
done
mail=$(cat)
from=$(printf '%s\n' "$mail" | sed -n 's/^From: *<\{0,1\}\([^>\r]*\)>\{0,1\}\r\{0,1\}$/\1/p' | head -1)
mode=$(sed -n 's/^ *mode = "\(.*\)";/\1/p' "$r/modules.local.d/boomail_from.conf" 2>/dev/null)
syms=() action='no action' msg=''
if [ -f "$r/lua.local.d/boomail-from.lua" ] && [ -n "$user" ] && [ "$from" != "$user" ]; then
  syms+=("\"BOOMAIL_FROM_NOT_OWNED\": {\"score\": 0, \"description\": \"boomail: the header From is not owned by the login (${mode:-log-only})\", \"options\": [\"$from\"]}")
  [ "$mode" = enforce ] && { action=reject; msg="\"smtp_message\": \"From <$from> is not owned by $user\""; }
fi
score=0
if ! { grep -qs boomail_outbound_user "$r/local.d/settings.conf" && { [ -n "$user" ] || [[ $ip == 127.* ]]; }; }; then
  syms+=('"MIME_GOOD": {"score": -0.1}'); score=-0.1
fi
# boomail-dmarc.lua removes an X-Boomail-DMARC header the message brought.
milter='{}'
if [ -f "$r/lua.local.d/boomail-dmarc.lua" ] && printf '%s\n' "$mail" | grep -qi '^X-Boomail-DMARC:'; then
  milter='{"remove_headers": {"X-Boomail-DMARC": 0}}'
fi
IFS=,; printf '{"action": "%s", "score": %s, "symbols": {%s}, "messages": {%s}, "milter": %s}\n' "$action" "$score" "${syms[*]}" "$msg" "$milter"
