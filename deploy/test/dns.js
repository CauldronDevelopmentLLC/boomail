// A minimal DNS server over UDP for the real rspamd tests: TXT records from
// a table, NOERROR with no answer for other types of a known name, NXDOMAIN
// for the rest. Enough for SPF and DMARC lookups. Not a test file itself.

import dgram from 'node:dgram'

// records: { 'name.example': ['txt string', ...] } (names in lower case).
// Resolves to { port, close() }.
export function dnsServer(records) {
  const sock = dgram.createSocket('udp4')
  sock.on('message', (q, from) => {
    try {
      const id = q.readUInt16BE(0)
      let i = 12
      const labels = []
      while (q[i]) { labels.push(q.toString('latin1', i + 1, i + 1 + q[i])); i += q[i] + 1 }
      const qtype = q.readUInt16BE(i + 1)
      const question = q.subarray(12, i + 5)
      const name = labels.join('.').toLowerCase()
      const txts = records[name]
      const answers = []
      if (txts && qtype === 16) {
        for (const t of txts) {
          const chunks = []
          for (let k = 0; k < t.length || k === 0; k += 255) {
            const c = Buffer.from(t.slice(k, k + 255), 'latin1')
            chunks.push(Buffer.from([c.length]), c)
          }
          const rdata = Buffer.concat(chunks)
          const rr = Buffer.alloc(12)
          rr.writeUInt16BE(0xc00c, 0); rr.writeUInt16BE(16, 2); rr.writeUInt16BE(1, 4)
          rr.writeUInt32BE(60, 6); rr.writeUInt16BE(rdata.length, 10)
          answers.push(rr, rdata)
        }
      }
      const head = Buffer.alloc(12)
      head.writeUInt16BE(id, 0)
      head.writeUInt16BE(txts ? 0x8180 : 0x8183, 2)
      head.writeUInt16BE(1, 4)
      head.writeUInt16BE(answers.length / 2, 6)
      sock.send(Buffer.concat([head, question, ...answers]), from.port, from.address)
    } catch {
      // A query we cannot read gets no answer.
    }
  })
  return new Promise(resolve => sock.bind(0, '127.0.0.1', () => resolve({ port: sock.address().port, close: () => sock.close() })))
}
