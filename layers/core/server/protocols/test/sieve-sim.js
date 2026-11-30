// A small scripted ManageSieve server that answers like Dovecot Pigeonhole.
// CHECKSCRIPT and PUTSCRIPT accept a script when its braces and quotes
// balance and every "if header" test names both a header and a key.

import { ResponseReader, Parser, str } from '../tokenizer.js'
import { socketPair } from './sockets.js'

const CAPS = [
  '"IMPLEMENTATION" "Dovecot Pigeonhole"',
  '"SIEVE" "fileinto reject envelope encoded-character vacation subaddress comparator-i;ascii-numeric relational regex imap4flags copy include variables body enotify environment mailbox date index ihave duplicate mime foreverypart extracttext"',
  '"NOTIFY" "mailto"',
  '"SASL" "PLAIN"',
  '"VERSION" "1.0"'
]

export function validate(script) {
  const lines = script.split(/\r?\n/)
  let depth = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/"(?:[^"\\]|\\.)*"/g, '""')
    if ((l.match(/"/g) || []).length % 2) return `line ${i + 1}: error: unterminated string.`
    if (/^\s*if header :\w+ ""\s*\{/.test(l)) return `line ${i + 1}: error: the header test requires 2 positional arguments, but 1 were found.`
    depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length
  }
  if (depth !== 0) return `line ${lines.length}: error: unexpected end of file, expecting '}'.`
  return null
}

export function createSieveSim({ users = { 'test@example.com': 'secret' } } = {}) {
  const scripts = new Map()
  let active = ''

  function session(sock) {
    let user = null
    const send = l => sock.write(Buffer.isBuffer(l) ? l : l + '\r\n')
    const lit = t => `{${Buffer.byteLength(t)}}\r\n${t}`
    const greet = () => {
      CAPS.forEach(send)
      send('OK "Dovecot ready."')
    }
    greet()
    const reader = new ResponseReader(line => {
      const p = new Parser(line)
      const cmd = String(p.token()).toUpperCase()
      const a = p.all().map(x => (Array.isArray(x) ? x : str(x)))
      if (cmd !== 'AUTHENTICATE' && cmd !== 'LOGOUT' && cmd !== 'CAPABILITY' && !user) return send('NO "Not authenticated."')
      switch (cmd) {
        case 'AUTHENTICATE': {
          const [, u, pw] = Buffer.from(a[1] || '', 'base64').toString('utf8').split('\0')
          if (users[u] !== pw) return send('NO "Authentication failed."')
          user = u
          return send('OK "Logged in."')
        }
        case 'LISTSCRIPTS':
          for (const name of scripts.keys()) send(`"${name}"${name === active ? ' ACTIVE' : ''}`)
          return send('OK "Listscripts completed."')
        case 'GETSCRIPT':
          if (!scripts.has(a[0])) return send('NO (NONEXISTENT) "Script does not exist."')
          send(lit(scripts.get(a[0])))
          return send('OK "Getscript completed."')
        case 'CHECKSCRIPT': {
          const err = validate(a[0])
          if (err) return send(`NO ${lit(err + '\r\nerror: validation failed.')}`)
          return send('OK "Script is valid."')
        }
        case 'PUTSCRIPT': {
          const err = validate(a[1])
          if (err) return send(`NO ${lit(err + '\r\nerror: validation failed.')}`)
          scripts.set(a[0], a[1])
          return send('OK "PUTSCRIPT completed."')
        }
        case 'SETACTIVE':
          if (a[0] && !scripts.has(a[0])) return send('NO (NONEXISTENT) "There is no script by that name"')
          active = a[0]
          return send('OK "Setactive completed."')
        case 'DELETESCRIPT':
          if (!scripts.has(a[0])) return send('NO (NONEXISTENT) "There is no script by that name"')
          if (a[0] === active) return send('NO (ACTIVE) "You may not delete an active script"')
          scripts.delete(a[0])
          return send('OK "Deletescript completed."')
        case 'LOGOUT':
          send('OK "Logout completed."')
          return sock.end()
        default:
          return send('NO "Unknown command."')
      }
    })
    sock.on('data', d => reader.push(d))
  }

  return {
    scripts,
    get active() {
      return active
    },
    connect: () => {
      const [client, server] = socketPair()
      session(server)
      return client
    }
  }
}
