-- /etc/rspamd/lua.local.d/boomail-from.lua (root:root, 0644)
-- Installed by `stage.sh from-check`. rspamd loads every lua.local.d/*.lua.
--
-- Header From ownership for mail from a logged-in user. The From addresses of
-- a message whose sender logged in (task:get_user(), from the milter macro
-- {auth_authen}) must be owned by that login, by the same rules as the
-- envelope check on 127.0.0.1:10587 (deploy/postfix/master.cf.boomail):
--   - every login owns its own address;
--   - valias.txt ("key value[,value...]" per line, # comments) maps an address
--     to its owners; owners of owners own it too, up to 4 hops;
--   - a catch-all key "@domain" gives its owners every address in the domain.
-- Unlike Postfix, a hop that lists several addresses follows each of them,
-- and catch-all keys count at every hop (still at most 4 hops, cycle-safe).
--
-- Messages without a login (inbound mail, SquirrelMail on localhost port 25,
-- the sendmail command) are not checked.
--
-- Settings: the boomail_from section, from /etc/rspamd/local.d/boomail_from.conf
-- (included by /etc/rspamd/rspamd.conf.local):
--   mode   = "log-only" (default): add BOOMAIL_FROM_NOT_OWNED (score 0) and log
--            "enforce": also reject: 554 5.7.1 From <addr> is not owned by <login>
--   valias = "/var/www/etc/postfix/valias.txt"
-- valias.txt is an rspamd map: rspamd rereads it when it changes, no restart.

local rspamd_logger = require "rspamd_logger"
local lua_util = require "lua_util"

local N = 'boomail_from'
local SYMBOL = 'BOOMAIL_FROM_NOT_OWNED'
local MAX_HOPS = 4

local opts = rspamd_config:get_all_opt(N) or {}
local mode = opts.mode or 'log-only'
if mode ~= 'log-only' and mode ~= 'enforce' then
  rspamd_logger.errx(rspamd_config, '%s: unknown mode "%s"; using log-only', N, mode)
  mode = 'log-only'
end
local valias_path = opts.valias or '/var/www/etc/postfix/valias.txt'

-- key (lower case) -> list of owners (lower case)
local owners_of = {}

local function parse_valias(text)
  local t, n = {}, 0
  for line in tostring(text):gmatch('[^\r\n]+') do
    line = line:gsub('#.*$', '')
    local key, rest = line:match('^%s*(%S+)%s+(.-)%s*$')
    if key and rest ~= '' then
      key = key:lower()
      local list = t[key] or {}
      for v in rest:gmatch('[^,%s]+') do list[#list + 1] = v:lower() end
      if #list > 0 then t[key] = list; n = n + 1 end
    end
  end
  owners_of = t
  rspamd_logger.infox(rspamd_config, '%s: read %s entries from %s', N, n, valias_path)
end

rspamd_config:add_map({
  type = 'callback',
  url = 'file://' .. valias_path,
  description = 'boomail: valias.txt, the owners of each address',
  callback = parse_valias,
})

local function domain_key(addr)
  return addr:match('^[^@]+(@[^@]+)$')
end

-- Does login own addr? Breadth-first over valias.txt: each step looks up the
-- address itself and its "@domain" key. Every address reached is an owner.
local function owns(login, addr)
  if addr == login then return true end
  local seen = { [addr] = true }
  local level = { addr }
  for _ = 1, MAX_HOPS do
    local nxt = {}
    for _, a in ipairs(level) do
      for _, key in ipairs({ a, domain_key(a) }) do
        for _, o in ipairs(owners_of[key] or {}) do
          if o == login then return true end
          if not seen[o] then
            seen[o] = true
            nxt[#nxt + 1] = o
          end
        end
      end
    end
    if #nxt == 0 then break end
    level = nxt
  end
  return false
end

local function check_from(task)
  local user = task:get_user()
  if not user then return end
  local login = user:lower()
  local bad = {}
  local hdrs = task:get_header_full('From') or {}
  local from = task:get_from('mime') or {}
  if #hdrs > 0 and #from == 0 then
    bad[1] = '(no address)'
  end
  for _, f in ipairs(from) do
    local addr = (f.addr or ''):lower()
    if addr == '' or not addr:find('@', 1, true) then
      bad[#bad + 1] = addr ~= '' and addr or '(no address)'
    elseif not owns(login, addr) then
      bad[#bad + 1] = addr
    end
  end
  if #bad == 0 then return end
  local list = table.concat(bad, ', ')
  task:insert_result(SYMBOL, 1.0, bad)
  if mode == 'enforce' then
    rspamd_logger.infox(task, '%s: From <%s> is not owned by <%s>: rejected', N, list, login)
    task:set_pre_result({
      action = 'reject',
      message = string.format('From <%s> is not owned by %s', list, login),
      module = N,
    })
  else
    rspamd_logger.infox(task, '%s: From <%s> is not owned by <%s> (log-only: not rejected)', N, list, login)
  end
end

-- A prefilter, so it runs before any scoring rule: rspamd stops running
-- rules once a message passes the top action's score, and a forged message
-- that scores high must still be checked.
rspamd_config:register_symbol({
  name = SYMBOL,
  type = 'prefilter',
  priority = lua_util.symbols_priorities.high,
  callback = check_from,
  score = 0.0,
  group = 'boomail',
  description = 'boomail: the header From is not owned by the login (' .. mode .. ')',
})

rspamd_logger.infox(rspamd_config, '%s: header From check loaded, mode %s, map %s', N, mode, valias_path)
