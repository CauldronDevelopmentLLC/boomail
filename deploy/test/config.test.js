// Sanity checks on the deploy files. They catch edits that break a rule
// from the plan (#decisions, #spec-sieve) before anyone copies a file to the server.

import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const active = text => text.split('\n').filter(l => l.trim() && !l.trim().startsWith('#')).join('\n')

describe('systemd unit', () => {
  const unit = active(read('systemd/boomail.service'))
  it('listens on 127.0.0.1:3100 as the boomail user', () => {
    expect(unit).toMatch(/^User=boomail$/m)
    expect(unit).toMatch(/^Environment=HOST=127\.0\.0\.1$/m)
    expect(unit).toMatch(/^Environment=PORT=3100$/m)
    expect(unit).toMatch(/^ExecStart=\/usr\/bin\/node .*\.output\/server\/index\.mjs$/m)
  })
  it('never gains privileges and keeps no capabilities', () => {
    for (const line of ['NoNewPrivileges=yes', 'CapabilityBoundingSet=', 'ProtectSystem=strict', 'PrivateDevices=yes',
      'SystemCallFilter=@system-service', 'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6', 'IPAddressAllow=localhost', 'IPAddressDeny=any']) {
      expect(unit.split('\n')).toContain(line)
    }
    // Writable: the passdb directory only (boomail rewrites passdb itself).
    expect(unit.match(/^ReadWritePaths=.*$/gm)).toEqual(['ReadWritePaths=/var/www/etc/dovecot'])
    expect(unit).not.toMatch(/^SupplementaryGroups=/m) // passdb's group is boomail itself
  })
})

describe('unit file syntax', () => {
  it('has well-formed sections and keys', () => {
    const text = active(read('systemd/boomail.service'))
    expect([...text.matchAll(/^\[(\w+)\]$/gm)].map(m => m[1])).toEqual(['Unit', 'Service', 'Install'])
    for (const line of text.split('\n')) expect(line, line).toMatch(/^(\[\w+\]|[A-Z][A-Za-z]+=.*)$/)
  })
})

describe('systemd-analyze', () => {
  // Runs where systemd-analyze exists (it does on the Debian 13 server and works
  // unprivileged). It names unknown keys and bad values but still exits 0, so
  // the test wants no output at all.
  const tool = spawnSync('systemd-analyze', ['--version'], { encoding: 'utf8' })
  it.skipIf(tool.status !== 0)('verifies boomail.service with no complaints', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-units-'))
    try {
      const src = fileURLToPath(new URL('../systemd/', import.meta.url))
      fs.copyFileSync(path.join(src, 'boomail.service'), path.join(dir, 'boomail.service'))
      const r = spawnSync('systemd-analyze', ['verify', '--man=no', './boomail.service'],
        { cwd: dir, encoding: 'utf8', timeout: 60000 })
      expect(r.stdout + r.stderr).toBe('')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('no privilege-escalation tool', () => {
  // The word is built from parts so this file does not contain it either.
  const word = new RegExp(['s', 'u', 'd', 'o'].join(''), 'i')
  it('is mentioned nowhere in deploy/, comments and runbook included', () => {
    const hits = []
    const walk = dir => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (word.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(dir, p))
      }
    }
    walk(fileURLToPath(new URL('..', import.meta.url)))
    expect(hits).toEqual([])
  })
})

describe('apache', () => {
  const staging = active(read('apache/boomail-staging.conf'))
  it('proxies /boomail/ with the event stream first', () => {
    const events = staging.indexOf('ProxyPass        "/boomail/api/events"')
    const all = staging.indexOf('ProxyPass        "/boomail/" "http://127.0.0.1:3100/boomail/"')
    expect(events).toBeGreaterThan(-1)
    expect(all).toBeGreaterThan(events)
    expect(staging).toMatch(/\/boomail\/api\/events" flushpackets=on timeout=3600/)
  })
  it('streams the assistant chat like the event stream: before the catch-all, flushed, long timeout, no gzip', () => {
    const chat = staging.indexOf('ProxyPass        "/boomail/api/ai/chat"')
    const all = staging.indexOf('ProxyPass        "/boomail/" "http://127.0.0.1:3100/boomail/"')
    expect(chat).toBeGreaterThan(-1)
    expect(all).toBeGreaterThan(chat)
    expect(staging).toMatch(/^ProxyPass +"\/boomail\/api\/ai\/chat" "http:\/\/127\.0\.0\.1:3100\/boomail\/api\/ai\/chat" flushpackets=on timeout=3600 retry=0$/m)
    expect(staging).toMatch(/^ProxyPassReverse "\/boomail\/api\/ai\/chat" "http:\/\/127\.0\.0\.1:3100\/boomail\/api\/ai\/chat"$/m)
    // mod_deflate off for every /boomail/ response, the chat stream included.
    const block = /<Location "\/boomail\/">\n([\s\S]*?)<\/Location>/.exec(staging)[1]
    expect(block).toMatch(/^\s*SetEnv no-gzip 1$/m)
    // Shared origin: still the one /boomail/ path, no host of its own.
    expect(staging).not.toMatch(/ServerName|VirtualHost/)
  })
  it('has balanced Location blocks and quotes', () => {
    expect((staging.match(/^<Location /gm) || []).length).toBe((staging.match(/^<\/Location>$/gm) || []).length)
    for (const line of staging.split('\n')) expect((line.match(/"/g) || []).length % 2).toBe(0)
  })
  it('caps every request body once, at about 43 MB', () => {
    const blocks = [...staging.matchAll(/<Location "([^"]+)">\n([\s\S]*?)<\/Location>/g)]
    expect(blocks.map(m => m[1])).toEqual(['/boomail/'])
    const limit = Number(/^\s*LimitRequestBody (\d+)$/m.exec(blocks[0][2])[1])
    expect(limit).toBeGreaterThan(41 * 1024 * 1024) // the app's attachment cap
    expect(limit).toBeLessThan(44 * 1024 * 1024)
    expect(staging.match(/LimitRequestBody/g)).toHaveLength(1)
  })
  it('adds security headers without replacing the ones boomail sends', () => {
    expect(staging).toContain(`Header setifempty Content-Security-Policy "frame-ancestors 'none'; object-src 'none'; base-uri 'none'"`)
    expect(staging).toContain('Header setifempty X-Content-Type-Options "nosniff"')
    expect(staging).not.toMatch(/Header (always )?set (Content-Security-Policy|X-Content-Type-Options)/)
  })
  it('does not touch /webmail during staging', () => {
    expect(staging).not.toMatch(/webmail/)
  })
  it('cutover keeps SquirrelMail at /webmail-old and sends /webmail to /boomail/', () => {
    const webmail = active(read('apache/boomail-webmail.conf'))
    expect(webmail).toMatch(/^Alias \/webmail-old \/usr\/share\/squirrelmail$/m)
    expect(webmail).toContain('RedirectMatch 302 "^/webmail(/.*)?$" "/boomail/"')
    expect(new RegExp('^/webmail(/.*)?$').test('/webmail-old/')).toBe(false)
  })
})

describe('postfix', () => {
  const master = active(read('postfix/master.cf.boomail'))
  it('adds one loopback service on 10587 and nothing else', () => {
    const services = master.split('\n').filter(l => !/^\s/.test(l))
    expect(services).toEqual(['127.0.0.1:10587 inet n  -       n       -       -       smtpd'])
  })
  it('leaves the public 587 and smtps services alone', () => {
    expect(master).not.toMatch(/(^|[\s:])587\s/m)
    expect(master).not.toMatch(/^smtps/m)
  })
  it('needs a SASL login everywhere and never trusts mynetworks', () => {
    expect(master).not.toMatch(/mynetworks/)
    expect(master).toContain('-o smtpd_sasl_auth_enable=yes')
    expect(master).toContain('-o smtpd_client_restrictions=permit_sasl_authenticated,reject')
    expect(master).toContain('-o smtpd_recipient_restrictions=permit_sasl_authenticated,reject')
    expect(master).toContain('-o smtpd_relay_restrictions=permit_sasl_authenticated,reject')
    expect(master).toMatch(/-o smtpd_helo_restrictions=$/m)
  })
  it('checks the sender against valias.txt (exact, alias chains up to 4 hops, catch-all) and the self map', () => {
    const V = 'hash:/var/www/etc/postfix/valias.txt'
    const D = 'regexp:/etc/postfix/boomail-sender-domain.regexp'
    expect(master).toContain(`-o smtpd_sender_login_maps=unionmap:{${V},` +
      `pipemap:{${V},${V}},pipemap:{${V},${V},${V}},pipemap:{${V},${V},${V},${V}},` +
      `pipemap:{${D},${V}},pipemap:{${D},${V},${V}},pipemap:{${V},${D},${V}},` +
      'regexp:/etc/postfix/boomail-sender-self.regexp}\n')
    expect(master).toContain('-o smtpd_sender_restrictions=reject_sender_login_mismatch,permit_sasl_authenticated,reject')
  })
  it('allows AUTH PLAIN without TLS and keeps the global milters', () => {
    expect(master).toContain('-o smtpd_tls_auth_only=no')
    expect(master).toContain('-o smtpd_sasl_security_options=noanonymous')
    expect(master).toContain('-o milter_macro_daemon_name=ORIGINATING')
    expect(master).not.toMatch(/smtpd_milters/)
  })
  it('maps every address to itself', () => {
    expect(active(read('postfix/boomail-sender-self.regexp'))).toBe('/^(.+@.+)$/\t${1}')
  })
  it('turns an address into its @domain key for catch-all aliases', () => {
    const line = active(read('postfix/boomail-sender-domain.regexp'))
    expect(line).toBe('/^[^@]+(@[^@]+)$/\t${1}')
    expect('anyone@example.com'.replace(/^[^@]+(@[^@]+)$/, '$1')).toBe('@example.com')
  })
  it('keeps the delivery change in its own file', () => {
    expect(active(read('postfix/main.cf.cutover'))).toBe('virtual_transport = lmtp:unix:private/dovecot-lmtp')
  })
})

describe('rspamd', () => {
  const lua = read('rspamd/boomail-from.lua')
  const settings = active(read('rspamd/settings.conf.boomail'))
  it('checks the header From of logged-in users only, before any scoring rule', () => {
    expect(lua).toMatch(/local user = task:get_user\(\)\n\s+if not user then return end/)
    expect(lua).toContain("task:get_from('mime')")
    expect(lua).toMatch(/name = SYMBOL,\n\s+type = 'prefilter',/)
    expect(lua).toContain("local SYMBOL = 'BOOMAIL_FROM_NOT_OWNED'")
    expect(lua).toMatch(/score = 0\.0,/)
  })
  it('follows valias.txt like the 10587 owner map: 4 hops, catch-all keys, the login itself', () => {
    expect(lua).toContain('local MAX_HOPS = 4')
    expect(lua).toContain("url = 'file://' .. valias_path")
    expect(lua).toContain("opts.valias or '/var/www/etc/postfix/valias.txt'")
    expect(lua).toContain("return addr:match('^[^@]+(@[^@]+)$')")
  })
  it('rejects with a forced action in enforce mode, and only logs by default', () => {
    expect(lua).toContain("local mode = opts.mode or 'log-only'")
    expect(lua).toMatch(/if mode == 'enforce' then[\s\S]*?task:set_pre_result\(\{\n\s+action = 'reject',\n\s+message = string\.format\('From <%s> is not owned by %s'/)
  })
  it('gives outbound mail only the From check and signing, and leaves reject alone', () => {
    const rules = [...settings.matchAll(/^(\w+) \{\n([\s\S]*?)\n\}/gm)]
    expect(rules.map(m => m[1])).toEqual(['boomail_outbound_user', 'boomail_outbound_local'])
    expect(rules[0][2]).toMatch(/^ {2}authenticated = yes;$/m)
    expect(rules[1][2]).toMatch(/^ {2}ip = \["127\.0\.0\.0\/8", "::1"\];$/m)
    for (const [, , body] of rules) {
      expect(body).toContain('symbols_enabled = ["BOOMAIL_FROM_NOT_OWNED", "DKIM_SIGNED", "ARC_SIGNED"];')
      expect(body).toMatch(/"add header" = null;\n\s+greylist = null;\n\s+"rewrite subject" = null;/)
      expect(body).not.toMatch(/reject/)
    }
  })
})

describe('assistant drop-in', () => {
  const dropin = active(read('systemd/boomail-ai.conf'))
  it('keeps loopback, denies the LAN, link-local and multicast, and allows the rest', () => {
    expect(dropin.split('\n')).toEqual(['[Service]', 'IPAddressAllow=', 'IPAddressDeny=', 'IPAddressAllow=localhost',
      'IPAddressDeny=link-local multicast 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 fc00::/7'])
    // Every service boomail talks to is on loopback, which stays allowed.
    const env = active(read('systemd/boomail.env.example'))
    expect(env.match(/^NUXT_MAIL_\w+_HOST=.*$/gm)).toEqual(['NUXT_MAIL_IMAP_HOST=127.0.0.1', 'NUXT_MAIL_SMTP_HOST=127.0.0.1', 'NUXT_MAIL_SIEVE_HOST=127.0.0.1'])
  })
  it('leaves every other hardening line of the unit in place', () => {
    const unit = active(read('systemd/boomail.service'))
    expect(unit).toMatch(/^ProtectSystem=strict$/m)
    expect(unit).toMatch(/^User=boomail$/m)
    expect(unit).toMatch(/^Group=boomail$/m)
  })
})


describe('env file', () => {
  const env = Object.fromEntries(active(read('systemd/boomail.env.example')).split('\n').map(l => l.split('=')))
  it('uses the run-time NUXT_ names core reads', () => {
    expect(Object.keys(env).every(k => k.startsWith('NUXT_'))).toBe(true)
    expect(env).toMatchObject({
      NUXT_BACKEND: 'real', NUXT_MAIL_SMTP_PORT: '10587', NUXT_MAIL_SMTP_STARTTLS: 'false',
      NUXT_MAIL_IMAP_PORT: '143', NUXT_MAIL_SIEVE_PORT: '4190', NUXT_APP_BASE_URL: '/boomail/'
    })
  })
  it('names the assistant paths at their defaults, commented out', () => {
    const text = read('systemd/boomail.env.example')
    expect(text).toMatch(/^#NUXT_AI_SECRET_FILE=\/etc\/boomail\/secret$/m)
    expect(text).toMatch(/^#NUXT_AI_SITE_FILE=\/etc\/boomail\/ai\.json$/m)
  })
})

describe('dovecot', () => {
  it('serves ManageSieve on 127.0.0.1:4190 only', () => {
    const text = active(read('dovecot/boomail.d/50-boomail-managesieve.conf'))
    expect(text).toMatch(/listen = 127\.0\.0\.1\n\s+port = 4190/)
    expect(text).not.toMatch(/lmtp/)
  })
  it('keeps Sieve scripts and the active link out of the Maildir', () => {
    const text = active(read('dovecot/boomail.d/50-boomail-managesieve.conf'))
    expect(text).toContain('path = /var/spool/vmail/%{user | domain}/sieve/%{user | username}\n')
    expect(text).toContain('active_path = /var/spool/vmail/%{user | domain}/sieve/%{user | username}.sieve')
    // The Maildir is /var/spool/vmail/<domain>/<user>. Nothing may sit inside it.
    for (const m of text.matchAll(/path = (\S+)/g)) {
      expect(m[1].startsWith('/var/spool/vmail/%{user | domain}/%{user | username}')).toBe(false)
    }
    expect(text).not.toMatch(/~\//)
  })
  it('turns on LMTP with the sieve plugin and the global before rules', () => {
    const text = active(read('dovecot/boomail.d/60-boomail-lmtp-sieve.conf'))
    expect(text).toMatch(/unix_listener \/var\/spool\/postfix\/private\/dovecot-lmtp/)
    expect(text).toMatch(/mail_plugins \{\n\s+sieve = yes/)
    expect(text).toMatch(/type = before\n\s+driver = file\n\s+path = \/etc\/dovecot\/sieve\/before\.d/)
  })
  it('turns on full-text search with flatcurve, word-start matching and no stemming', () => {
    const text = active(read('dovecot/boomail.d/70-boomail-fts.conf'))
    expect(text).toMatch(/^mail_plugins \{\n\s+fts = yes\n\s+fts_flatcurve = yes\n\}/m)
    expect(text).toMatch(/^fts_autoindex = yes$/m)
    expect(text).toMatch(/^fts flatcurve \{\n(\s+#.*\n)*\s+substring_search = no\n\}/m)
    expect(text).toMatch(/^language_tokenizers = generic email-address$/m)
    // "contains" search: no stemming and no stop words, in index and query alike.
    expect(text).not.toMatch(/snowball|stopwords/)
    // Only the global plugin list: no protocol block, no paths, nothing in the Maildir.
    expect(text).not.toMatch(/protocol|path/)
  })
  it('safe senders: the rule skips Spam for a listed sender unless DMARC fails, and keeps a per-user binary', () => {
    const rule = active(read('dovecot/sieve/10-spam-safe-senders.sieve'))
    expect(rule).toContain('include :global :optional "boomail-safe-site";')
    expect(rule).toContain('include :personal :optional "boomail-safe";')
    expect(rule).toContain('global "boomail_safe";')
    expect(rule).toMatch(/if allof \(header :is "X-Spam" "Yes",\s+anyof \(not string :is "\$\{boomail_safe\}" "1", header :is "X-Boomail-DMARC" "fail"\)\) \{\n\s+fileinto :create "Spam";\n\s+stop;\n\}/)
    const conf = active(read('dovecot/boomail.d/65-boomail-safe-senders.conf'))
    expect(conf).toMatch(/sieve_script boomail_global \{\n\s+type = global\n\s+driver = file\n\s+path = \/etc\/dovecot\/sieve\/global\n\}/)
    // Outside the Maildir (/var/spool/vmail/<domain>/<user>), in the domain's sieve directory.
    expect(conf).toMatch(/sieve_script boomail_before \{\n\s+bin_path = \/var\/spool\/vmail\/%\{user \| domain\}\/sieve\/\.boomail-bin\/%\{user \| username\}\n\}/)
    // The DMARC rule: reject and quarantine policies only, and it always removes the incoming header.
    const lua = read('rspamd/boomail-dmarc.lua')
    expect(lua).toContain("local FAILURES = { 'DMARC_POLICY_REJECT', 'DMARC_POLICY_QUARANTINE' }")
    expect(lua).toContain('remove = { [HEADER] = 0 }')
  })
  it('has the spam rule from the plan', () => {
    expect(active(read('dovecot/sieve/before.d/10-spam.sieve'))).toBe(
      'require ["fileinto", "mailbox"];\nif header :is "X-Spam" "Yes" { fileinto :create "Spam"; stop; }')
  })
})
