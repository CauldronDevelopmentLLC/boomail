# /etc/dovecot/sieve/before.d/10-spam.sieve   (global, runs first, user decision)
require ["fileinto", "mailbox"];
if header :is "X-Spam" "Yes" { fileinto :create "Spam"; stop; }
