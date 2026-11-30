// Opens TCP and TLS sockets for the protocol clients.
//
// Tests pass connect(opts) and upgrade(socket, opts) to use fake sockets. A
// fake socket is an EventEmitter with write(data), end() and destroy() that
// emits 'data', 'error' and 'close'.

import net from 'node:net'
import tls from 'node:tls'
import { BoomailError } from '#shared/errors.js'

export async function openSocket({ host = '127.0.0.1', port, secure = false, tls: tlsOptions = {}, connect, timeout = 15000 }) {
  if (connect) return await connect({ host, port, secure })
  return await new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, ...tlsOptions })
      : net.connect({ host, port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new BoomailError('MAIL_SERVER', `Timed out connecting to ${host}:${port}.`))
    }, timeout)
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer)
      socket.setKeepAlive?.(true, 60000)
      resolve(socket)
    })
    socket.once('error', e => {
      clearTimeout(timer)
      reject(new BoomailError('MAIL_SERVER', `Cannot connect to ${host}:${port}: ${e.message}`, { cause: e }))
    })
  })
}

// STARTTLS: wraps a plain socket in TLS. The caller removes its own listeners
// from the plain socket first.
export async function upgradeSocket(socket, { host = '127.0.0.1', tls: tlsOptions = {}, upgrade, timeout = 15000 }) {
  if (upgrade) return await upgrade(socket, { host })
  return await new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: net.isIP(host) ? undefined : host, ...tlsOptions })
    const timer = setTimeout(() => {
      secure.destroy()
      reject(new BoomailError('MAIL_SERVER', 'Timed out starting TLS.'))
    }, timeout)
    secure.once('secureConnect', () => {
      clearTimeout(timer)
      resolve(secure)
    })
    secure.once('error', e => {
      clearTimeout(timer)
      reject(new BoomailError('MAIL_SERVER', `TLS failed: ${e.message}`, { cause: e }))
    })
  })
}
