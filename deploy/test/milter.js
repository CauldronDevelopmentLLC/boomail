// A minimal milter client (protocol 6), playing Postfix's side against the
// rspamd proxy (milter = yes). It sends one message the way Postfix's
// smtpd_milters does and returns what the milter answered at the end of the
// message: the action and any headers it added. Not a test file itself.

import net from 'node:net'

const SMFIF_ADDHDRS = 0x01, SMFIF_CHGBODY = 0x02, SMFIF_ADDRCPT = 0x04, SMFIF_DELRCPT = 0x08,
  SMFIF_CHGHDRS = 0x10, SMFIF_QUARANTINE = 0x20, SMFIF_CHGFROM = 0x40, SMFIF_SETSYMLIST = 0x100
const ACTIONS = SMFIF_ADDHDRS | SMFIF_CHGBODY | SMFIF_ADDRCPT | SMFIF_DELRCPT | SMFIF_CHGHDRS |
  SMFIF_QUARANTINE | SMFIF_CHGFROM | SMFIF_SETSYMLIST
// The "no reply" flags a milter may ask for. We offer them (as Postfix does)
// and then wait for a reply only to the steps the milter did not exempt.
const NR = { C: 0x1000, H: 0x2000, M: 0x4000, R: 0x8000, T: 0x10000, L: 0x80, N: 0x40000, B: 0x80000 }
const NR_ALL = Object.values(NR).reduce((a, b) => a | b, 0)

const z = s => Buffer.from(s + '\0')

function packet(cmd, data = Buffer.alloc(0)) {
  const head = Buffer.alloc(5)
  head.writeUInt32BE(data.length + 1, 0)
  head.write(cmd, 4, 'latin1')
  return Buffer.concat([head, data])
}

// msg: { ip, helo, user, from, rcpt, headers: [[name, value]], body }
export function milterSend(port, msg, { host = '127.0.0.1', timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, host)
    let buf = Buffer.alloc(0)
    let waiting = null
    const added = []
    const timer = setTimeout(() => { s.destroy(); reject(new Error('milter: no reply in time')) }, timeout)
    s.on('error', e => { clearTimeout(timer); reject(e) })
    s.on('data', d => {
      buf = Buffer.concat([buf, d])
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
        const len = buf.readUInt32BE(0)
        const cmd = buf.toString('latin1', 4, 5)
        const data = buf.subarray(5, 4 + len)
        buf = buf.subarray(4 + len)
        if (waiting) waiting(cmd, data)
      }
    })
    // Read replies until a final one (not progress, not a modification).
    const reply = () => new Promise(res => {
      waiting = (cmd, data) => {
        if (cmd === 'h') { const [n, v] = data.toString().split('\0'); added.push([n, v]) }
        // insert or change header: index(4) name\0 value\0
        if (cmd === 'i' || cmd === 'm') { const [n, v] = data.subarray(4).toString().split('\0'); added.push([n, v]) }
        if (cmd === 'q') added.push(['(quarantine)', data.toString().replace(/\0+$/, '')])
        // Anything else that is not a final reply is progress or a modification.
        if (!'acdrtyfO'.includes(cmd)) return
        waiting = null
        res({ cmd, data })
      }
    })
    let proto = 0
    const step = async (cmd, data) => {
      s.write(packet(cmd, data))
      if (NR[cmd] && (proto & NR[cmd])) return null
      const r = await reply()
      if (r.cmd !== 'c') return r
      return null
    }
    const macro = (forCmd, pairs) => s.write(packet('D', Buffer.concat([Buffer.from(forCmd), ...pairs.flatMap(([k, v]) => [z(k), z(v)])])))
    const finish = r => {
      clearTimeout(timer)
      s.end(packet('Q'))
      const text = r.cmd === 'y' ? r.data.toString().replace(/\0+$/, '') : ''
      const action = { a: 'accept', c: 'continue', r: 'reject', t: 'tempfail', d: 'discard', y: 'reply' }[r.cmd] || r.cmd
      resolve({ action, text, headers: added })
    }
    ;(async () => {
      const opt = Buffer.alloc(12)
      opt.writeUInt32BE(6, 0); opt.writeUInt32BE(ACTIONS, 4); opt.writeUInt32BE(NR_ALL, 8)
      s.write(packet('O', opt))
      const neg = await reply()
      proto = neg.data.readUInt32BE(8)
      macro('C', [['j', 'mail.example.com'], ['{daemon_name}', 'smtpd']])
      const ipdata = Buffer.concat([z(msg.helo || 'client.example.net'), Buffer.from('4'), Buffer.from([0x30, 0x39]), z(msg.ip || '192.0.2.10')])
      let r = await step('C', ipdata); if (r) return finish(r)
      r = await step('H', z(msg.helo || 'client.example.net')); if (r) return finish(r)
      const mailMacros = [['{mail_addr}', msg.from]]
      if (msg.user) mailMacros.push(['{auth_type}', 'PLAIN'], ['{auth_authen}', msg.user])
      macro('M', mailMacros)
      r = await step('M', z(`<${msg.from}>`)); if (r) return finish(r)
      macro('R', [['{rcpt_addr}', msg.rcpt]])
      r = await step('R', z(`<${msg.rcpt}>`)); if (r) return finish(r)
      macro('T', [['i', 'ABC123']])
      r = await step('T'); if (r) return finish(r)
      for (const [n, v] of msg.headers) { r = await step('L', Buffer.concat([z(n), z(v)])); if (r) return finish(r) }
      r = await step('N'); if (r) return finish(r)
      r = await step('B', Buffer.from(msg.body.replace(/\r?\n/g, '\r\n'))); if (r) return finish(r)
      s.write(packet('E'))
      finish(await reply())
    })().catch(e => { clearTimeout(timer); s.destroy(); reject(e) })
  })
}
