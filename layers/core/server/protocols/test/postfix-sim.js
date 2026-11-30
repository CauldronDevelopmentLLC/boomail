// A small scripted SMTP server that answers like the Postfix submission
// service: EHLO, STARTTLS, AUTH PLAIN, MAIL FROM with the sender-login check,
// RCPT TO, DATA, RSET, QUIT. Sent messages land in sim.sent.
// requireTls true (default) acts like port 587: STARTTLS before AUTH.
// requireTls false acts like boomail's loopback-only service on
// 127.0.0.1:10587: no STARTTLS, AUTH PLAIN in the clear.

import { socketPair } from './sockets.js'

export function createPostfixSim({ users = { 'test@example.com': 'secret' }, owns = { 'test@example.com': ['test@example.com'] }, maxSize = 52428800, requireTls = true } = {}) {
  const sent = []

  function session(sock) {
    const st = { tls: false, user: null, from: null, rcpt: [], data: null }
    let buf = ''
    const send = l => sock.write(l + '\r\n')
    send('220 mail.example.com ESMTP Postfix')
    const ehlo = () => {
      const ext = ['mail.example.com', 'PIPELINING', `SIZE ${maxSize}`]
      if (requireTls && !st.tls) ext.push('STARTTLS')
      if (st.tls || !requireTls) ext.push('AUTH PLAIN LOGIN')
      ext.push('ENHANCEDSTATUSCODES', '8BITMIME', 'SMTPUTF8', 'CHUNKING')
      ext.forEach((e, i) => send(`250${i === ext.length - 1 ? ' ' : '-'}${e}`))
    }
    sock.on('data', d => {
      buf += d.toString('latin1')
      for (;;) {
        if (st.data !== null) {
          const end = buf.indexOf('\r\n.\r\n')
          const startEnd = st.data === '' && buf.startsWith('.\r\n') ? 0 : -1
          if (end < 0 && startEnd < 0) return
          const cut = startEnd === 0 ? 0 : end + 2
          const body = (st.data + buf.slice(0, cut)).replace(/^\.\./gm, '.')
          buf = buf.slice(cut + 3)
          sent.push({ from: st.from, to: st.rcpt, raw: Buffer.from(body, 'latin1') })
          st.data = null
          st.from = null
          st.rcpt = []
          send(`250 2.0.0 Ok: queued as Q${sent.length}`)
          continue
        }
        const i = buf.indexOf('\r\n')
        if (i < 0) return
        const line = buf.slice(0, i)
        buf = buf.slice(i + 2)
        const [verb] = line.split(' ')
        const V = verb.toUpperCase()
        if (V === 'EHLO') ehlo()
        else if (V === 'STARTTLS') {
          send('220 2.0.0 Ready to start TLS')
          st.tls = true
        } else if (V === 'AUTH') {
          const [, mech, token] = line.split(' ')
          const [, u, p] = Buffer.from(token || '', 'base64').toString('utf8').split('\0')
          if ((requireTls && !st.tls) || mech.toUpperCase() !== 'PLAIN' || users[u] !== p) send('535 5.7.8 Error: authentication failed: authentication failure')
          else {
            st.user = u
            send('235 2.7.0 Authentication successful')
          }
        } else if (V === 'MAIL') {
          const addr = /<([^>]*)>/.exec(line)?.[1] || ''
          if (!st.user) send('530 5.7.0 Must issue a STARTTLS command first')
          else if (!(owns[st.user] || []).includes(addr.toLowerCase())) {
            send(`553 5.7.1 <${addr}>: Sender address rejected: not owned by user ${st.user}`)
          } else {
            st.from = addr
            send('250 2.1.0 Ok')
          }
        } else if (V === 'RCPT') {
          const addr = /<([^>]*)>/.exec(line)?.[1] || ''
          if (!st.from) send('503 5.5.1 Error: need MAIL command')
          else if (addr.endsWith('@refused.example')) send(`550 5.1.1 <${addr}>: Recipient address rejected: User unknown`)
          else {
            st.rcpt.push(addr)
            send('250 2.1.5 Ok')
          }
        } else if (V === 'DATA') {
          if (!st.rcpt.length) send('554 5.5.1 Error: no valid recipients')
          else {
            st.data = ''
            send('354 End data with <CR><LF>.<CR><LF>')
          }
        } else if (V === 'RSET') {
          st.from = null
          st.rcpt = []
          send('250 2.0.0 Ok')
        } else if (V === 'QUIT') {
          send('221 2.0.0 Bye')
          sock.end()
        } else send('502 5.5.2 Error: command not recognized')
      }
    })
  }

  return {
    sent,
    connect: () => {
      const [client, server] = socketPair()
      session(server)
      return client
    },
    upgrade: s => s
  }
}
