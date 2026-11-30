// Login failure lines in the SquirrelMail squirrel_logger format, which the
// stock fail2ban "squirrelmail" filter reads:
//   failregex  = ^ \[LOGIN_ERROR\].*from <HOST>: Unknown user or password incorrect\.$
//   datepattern = ^%%m/%%d/%%Y %%H:%%M:%%S
// Example:
//   11/15/2026 22:01:05 [LOGIN_ERROR] dan@example.com (boomail) from 203.0.113.9: Unknown user or password incorrect.

import { appendFileSync } from 'node:fs'

const pad = n => String(n).padStart(2, '0')
const clean = v => String(v ?? '').replace(/[^\x21-\x7e]/g, '?').slice(0, 320) || '-'

export function formatAuthFailure({ user, ip, date = new Date() }) {
  const d = `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return `${d} [LOGIN_ERROR] ${clean(user)} (boomail) from ${clean(ip)}: Unknown user or password incorrect.`
}

// file: append to this file; empty: write to stderr (journald).
export function logAuthFailure({ user, ip, file = '', date }) {
  const line = formatAuthFailure({ user, ip, date })
  if (file) {
    try {
      appendFileSync(file, line + '\n', { mode: 0o640 })
      return line
    } catch (err) {
      console.error(`boomail: cannot write ${file}: ${err.message}`)
    }
  }
  console.error(line)
  return line
}
