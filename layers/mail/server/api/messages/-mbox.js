// mboxrd: each message starts with a "From " line, has LF line ends, and
// gets one more ">" on every line that matches /^>*From /, so readers can
// undo the quoting exactly. Bytes go through latin1, which maps each byte to
// one character and back, so 8-bit mail is kept as it was.

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = n => String(n).padStart(2, '0')

// "From MAILER-DAEMON Tue Nov  3 09:05:00 2026" (asctime, UTC).
export function fromLine(date) {
  let d = new Date(date)
  if (Number.isNaN(d.getTime())) d = new Date(0)
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`
  const day = String(d.getUTCDate()).padStart(2, ' ')
  return `From MAILER-DAEMON ${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${day} ${time} ${d.getUTCFullYear()}\n`
}

// One message (raw RFC 822 bytes) as an mboxrd entry, ending in a blank line.
export function mboxEntry(raw, internalDate) {
  let text = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('latin1')
  text = text.replace(/\r\n/g, '\n').replace(/^(>*From )/gm, '>$1')
  if (!text.endsWith('\n')) text += '\n'
  return Buffer.from(fromLine(internalDate) + text + '\n', 'latin1')
}

// List rows ({ uid, size }) -> uid batches of at most count messages and,
// unless one message is bigger, maxBytes. Small batches keep memory low and
// let the user's other requests run between them on the IMAP connection.
export function batches(rows, { count = 50, maxBytes = 20 * 1024 * 1024 } = {}) {
  const out = []
  let cur = []
  let bytes = 0
  for (const r of rows) {
    if (cur.length && (cur.length >= count || bytes + r.size > maxBytes)) {
      out.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(r.uid)
    bytes += r.size
  }
  if (cur.length) out.push(cur)
  return out
}

// "boomail-20261124.mbox.gz"
export function exportName(now = new Date()) {
  return `boomail-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}.mbox.gz`
}
