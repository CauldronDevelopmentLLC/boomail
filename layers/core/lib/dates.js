// Dates written into mail text, shared by the server (compose.init) and the
// options samples. No Vue, so server code can import it.

// The date in a reply's quote line and a forward's Date line, in the user's
// time zone and language. English keeps SquirrelMail's "Sun, Nov 15 2026 10:42".
export function citationDate(date, timeZone = 'UTC', lang = 'en') {
  if (!date) return ''
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return ''
  const opts = {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }
  const fmt = tz => {
    if (lang && lang !== 'en') return new Intl.DateTimeFormat(lang, { ...opts, timeZone: tz }).format(d)
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz }).formatToParts(d).map(x => [x.type, x.value]))
    return `${p.weekday}, ${p.month} ${p.day} ${p.year} ${p.hour}:${p.minute}`
  }
  try {
    return fmt(timeZone)
  } catch {
    return fmt('UTC')
  }
}
