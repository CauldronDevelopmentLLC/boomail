# Stand-in for rspamadm: configtest, and configdump of the sections check.sh reads.
r=$BOOMAIL_STAGE_ROOT/etc/rspamd
case $1 in
  configtest)
    [[ " $SHIM_FAIL " == *" rspamd "* ]] && { echo 'rspamadm: cannot parse configuration' >&2; exit 1; }
    echo 'syntax OK' ;;
  configdump)
    case $2 in
      boomail_from)
        f=$r/modules.local.d/boomail_from.conf
        [ -f "$f" ] || exit 0
        echo '*** Section boomail_from ***'
        sed -n '/^boomail_from {/,/^}/p' "$f" | sed '1d;$d; s/^ *//'
        echo '*** End of section boomail_from ***' ;;
      settings)
        echo '*** Section settings ***'
        [ -f "$r/local.d/settings.conf" ] && grep -v '^#' "$r/local.d/settings.conf"
        echo '*** End of section settings ***' ;;
    esac ;;
esac
true
