-- /etc/rspamd/lua.local.d/boomail-dmarc.lua (root:root, 0644)
-- Installed by `stage.sh safe-senders`. rspamd loads every lua.local.d/*.lua.
--
-- Safe senders skip the Spam folder (deploy/dovecot/sieve/10-spam-safe-senders.sieve),
-- unless the message fails DMARC: then its From is likely forged. This rule
-- tells the Sieve rule so, with one header:
--   - it removes every X-Boomail-DMARC header the message brought, so only
--     this server sets it;
--   - it adds "X-Boomail-DMARC: fail" when rspamd's DMARC module found a
--     failure under a policy of reject or quarantine (DMARC_POLICY_REJECT,
--     DMARC_POLICY_QUARANTINE). Not under p=none (DMARC_POLICY_SOFTFAIL): the
--     domain's owner has not asked receivers to act on failures, and lists
--     and forwarders break DMARC often. Not on a DNS failure (DMARC_DNSFAIL):
--     that is not evidence of forgery.
-- The header changes nothing else: rspamd's score, X-Spam and greylisting
-- stay as they are.
--
-- A postfilter, so it runs after the DMARC module. Mail from logged-in users
-- and from the server itself runs only the rules settings.conf.boomail
-- enables (the outbound step), so this rule does not run for it.

local rspamd_logger = require "rspamd_logger"
local lua_mime = require "lua_mime"

local N = 'boomail_dmarc'
local HEADER = 'X-Boomail-DMARC'
local FAILURES = { 'DMARC_POLICY_REJECT', 'DMARC_POLICY_QUARANTINE' }

local function mark(task)
  local add = {}
  for _, s in ipairs(FAILURES) do
    if task:has_symbol(s) then
      add[HEADER] = { order = 0, value = 'fail' }
      rspamd_logger.infox(task, '%s: %s: adding %s: fail', N, s, HEADER)
      break
    end
  end
  -- 0: remove every instance of the header.
  lua_mime.modify_headers(task, { remove = { [HEADER] = 0 }, add = add })
end

rspamd_config:register_symbol({
  name = 'BOOMAIL_DMARC_HEADER',
  type = 'postfilter',
  callback = mark,
  score = 0.0,
  group = 'boomail',
  flags = 'empty,nostat',
  description = 'boomail: X-Boomail-DMARC: fail on a DMARC reject or quarantine failure',
})

rspamd_logger.infox(rspamd_config, '%s: the X-Boomail-DMARC header rule loaded', N)
