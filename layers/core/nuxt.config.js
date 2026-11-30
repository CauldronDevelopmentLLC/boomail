// Layer "core". See README.md.
// Runtime config can be changed at run time with NUXT_<KEY> environment
// variables, for example NUXT_DATA_DIR or NUXT_PUBLIC_APP_NAME.

import { defineNuxtConfig } from 'nuxt/config'

export default defineNuxtConfig({
  runtimeConfig: {
    // Prefs live in <dataDir>/users/<lowercase-address>/prefs.json.
    dataDir: process.env.BOOMAIL_DATA_DIR || '/var/lib/boomail',
    // Temp uploads live in <uploadDir>/<session-id>/.
    uploadDir: process.env.BOOMAIL_UPLOAD_DIR || '/var/spool/boomail/upload',
    // The session cookie is Secure. Browsers accept it on http://localhost too.
    cookieSecure: process.env.BOOMAIL_COOKIE_SECURE !== '0',
    // Behind Apache: take the client IP from X-Forwarded-For.
    trustProxy: process.env.BOOMAIL_TRUST_PROXY !== '0',
    // Login failures for fail2ban. Empty: write them to stderr (the journal).
    authLog: process.env.BOOMAIL_AUTH_LOG || '',
    // Domain for a login typed without "@" when the Host header has none
    // (an IP address or localhost). Empty: such logins must use the full
    // address. Run time: NUXT_LOGIN_DOMAIN.
    loginDomain: process.env.BOOMAIL_LOGIN_DOMAIN || '',
    // AI assistant (phase 4). The site file turns AI on (missing: off for
    // everyone). The secret (at least 32 bytes, boomail 0600) encrypts the
    // users' provider keys; with the fake backend a missing secret is made
    // in <dataDir>/secret. Run time: NUXT_AI_SITE_FILE, NUXT_AI_SECRET_FILE.
    aiSiteFile: process.env.BOOMAIL_AI_SITE_FILE || '/etc/boomail/ai.json',
    aiSecretFile: process.env.BOOMAIL_AI_SECRET_FILE || '/etc/boomail/secret',
    // Mail services, all on loopback without TLS. Core turns these into the
    // adapter config ({ imap, smtp, sieve }, see server/adapters/real/config.js).
    //   IMAP: Dovecot on 127.0.0.1:143.
    //   SMTP: boomail's loopback-only Postfix submission service on
    //         127.0.0.1:10587, AUTH PLAIN without TLS. smtpStarttls turns
    //         STARTTLS on for a service that needs it.
    //   ManageSieve: 127.0.0.1:4190.
    // Run-time env: NUXT_MAIL_IMAP_HOST, NUXT_MAIL_IMAP_PORT, NUXT_MAIL_SMTP_HOST,
    // NUXT_MAIL_SMTP_PORT, NUXT_MAIL_SMTP_STARTTLS, NUXT_MAIL_SIEVE_HOST, NUXT_MAIL_SIEVE_PORT.
    mail: {
      imapHost: process.env.BOOMAIL_IMAP_HOST || '127.0.0.1',
      imapPort: Number(process.env.BOOMAIL_IMAP_PORT || 143),
      smtpHost: process.env.BOOMAIL_SMTP_HOST || '127.0.0.1',
      smtpPort: Number(process.env.BOOMAIL_SMTP_PORT || 10587),
      smtpStarttls: process.env.BOOMAIL_SMTP_STARTTLS === '1',
      sieveHost: process.env.BOOMAIL_SIEVE_HOST || '127.0.0.1',
      sievePort: Number(process.env.BOOMAIL_SIEVE_PORT || 4190)
    },
    public: {
      // One name and logo for the whole install (plan #decisions, Branding).
      appName: process.env.BOOMAIL_APP_NAME || 'BooMail',
      logo: process.env.BOOMAIL_LOGO || ''
    }
  }
})
