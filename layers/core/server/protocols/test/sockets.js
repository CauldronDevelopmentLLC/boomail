// Fake sockets for the protocol tests. Nothing here touches the network.
//
// replay(script, { split }) plays a hand-written transcript:
//   S('* OK ready')       the server sends this line (CRLF added)
//   S(buffer)             the server sends these bytes as they are
//   C('A1 LOGIN a b')     the client must send this line next
//   C(/^A1 LOGIN /)       ... or a line that matches
//   C(buffer)             ... or exactly these bytes
//   CLOSE                 the server closes the connection
// split(buffer) -> [chunks] cuts each server send into socket reads, so tests
// can split a literal at every byte offset.
//
// socketPair() gives two connected fake sockets for the scripted servers.

import { EventEmitter } from 'node:events'

const CRLF = '\r\n'

export const S = x => ({ s: Buffer.isBuffer(x) ? x : Buffer.from(x + CRLF) })
export const C = x => ({ c: x instanceof RegExp ? x : Buffer.isBuffer(x) ? x : Buffer.from(x + CRLF) })
export const CLOSE = { close: true }

export function replay(script, { split } = {}) {
  const sock = new EventEmitter()
  const state = { errors: [], sent: [], done: false, closed: false }
  let i = 0
  let pending = Buffer.alloc(0)
  let queue = Promise.resolve()

  const deliver = buf => {
    const chunks = split ? split(buf) : [buf]
    for (const c of chunks) {
      queue = queue.then(() => new Promise(r => setImmediate(() => {
        if (!state.closed && c.length) sock.emit('data', Buffer.from(c))
        r()
      })))
    }
  }

  const close = () => {
    queue = queue.then(() => new Promise(r => setImmediate(() => {
      if (!state.closed) {
        state.closed = true
        sock.emit('close')
      }
      r()
    })))
  }

  const serverTurn = () => {
    const out = []
    while (i < script.length && (script[i].s || script[i].close)) {
      if (script[i].close) {
        if (out.length) deliver(Buffer.concat(out.splice(0)))
        i++
        close()
        continue
      }
      out.push(script[i++].s)
    }
    if (out.length) deliver(Buffer.concat(out))
    if (i >= script.length) state.done = true
  }

  sock.write = data => {
    const b = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data)
    state.sent.push(b)
    pending = Buffer.concat([pending, b])
    while (i < script.length && script[i].c) {
      const exp = script[i].c
      if (exp instanceof RegExp) {
        const idx = pending.indexOf(CRLF)
        if (idx < 0) break
        const line = pending.toString('utf8', 0, idx)
        if (!exp.test(line)) {
          state.errors.push(`step ${i}: expected ${exp}, got ${JSON.stringify(line)}`)
          pending = Buffer.alloc(0)
          break
        }
        pending = pending.subarray(idx + 2)
      } else {
        if (pending.length < exp.length) {
          if (!exp.subarray(0, pending.length).equals(pending)) {
            state.errors.push(`step ${i}: expected ${JSON.stringify(exp.toString())}, got ${JSON.stringify(pending.toString())}`)
            pending = Buffer.alloc(0)
          }
          break
        }
        if (!pending.subarray(0, exp.length).equals(exp)) {
          state.errors.push(`step ${i}: expected ${JSON.stringify(exp.toString())}, got ${JSON.stringify(pending.toString())}`)
          pending = Buffer.alloc(0)
          break
        }
        pending = pending.subarray(exp.length)
      }
      i++
      serverTurn()
    }
    if (i >= script.length && pending.length && !state.closed) state.errors.push(`extra client data: ${JSON.stringify(pending.toString())}`)
    return true
  }
  sock.end = () => close()
  sock.destroy = () => {
    if (!state.closed) {
      state.closed = true
      setImmediate(() => sock.emit('close'))
    }
  }
  sock.setKeepAlive = () => {}
  sock.state = state
  serverTurn()
  return sock
}

// Splits a buffer into two reads at offset k.
export const splitAt = k => buf => (k > 0 && k < buf.length ? [buf.subarray(0, k), buf.subarray(k)] : [buf])

// Splits a buffer into reads of n bytes.
export const chunksOf = n => buf => {
  const out = []
  for (let i = 0; i < buf.length; i += n) out.push(buf.subarray(i, i + n))
  return out
}

// Two connected fake sockets. Data written on one arrives on the other in a
// later turn of the event loop, in order.
export function socketPair() {
  const a = new EventEmitter()
  const b = new EventEmitter()
  let ending = false
  let closed = false
  const link = (from, to) => {
    from.write = d => {
      if (ending) return false
      const buf = Buffer.from(d)
      setImmediate(() => {
        if (!closed) to.emit('data', buf)
      })
      return true
    }
    from.end = () => from.destroy()
    from.destroy = () => {
      if (ending) return
      ending = true
      // Data already written still arrives, then both ends close.
      setImmediate(() => {
        closed = true
        a.emit('close')
        b.emit('close')
      })
    }
    from.setKeepAlive = () => {}
  }
  link(a, b)
  link(b, a)
  return [a, b]
}
