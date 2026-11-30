# /etc/dovecot/sieve/before.d/10-spam.sieve with safe senders (global, runs first).
# Installed by stage.sh safe-senders in place of before.d/10-spam.sieve;
# stage.sh rollback safe-senders puts that one back.
#
# rspamd adds "X-Spam: Yes" at its add_header score. Such mail goes to Spam,
# unless the From is on the site-wide list (global script boomail-safe-site)
# or on the user's own list (personal script boomail-safe, written by
# boomail); either sets the global variable boomail_safe to "1". A listed
# sender still goes to Spam when rspamd found a DMARC failure (it adds
# "X-Boomail-DMARC: fail" and removes any such header the message brought).
# Mail that does not go to Spam goes on to the user's own filters.
require ["fileinto", "mailbox", "include", "variables"];
global "boomail_safe";
include :global :optional "boomail-safe-site";
include :personal :optional "boomail-safe";
if allof (header :is "X-Spam" "Yes",
          anyof (not string :is "${boomail_safe}" "1", header :is "X-Boomail-DMARC" "fail")) {
  fileinto :create "Spam";
  stop;
}
