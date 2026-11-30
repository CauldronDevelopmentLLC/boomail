// Text for list cells: addresses, dates and sizes. Pure functions, so the
// components and tests share them.

// "Ann Example, bob@example.com"
export function addressText(list) {
  return (list || []).map(a => a.name || a.address).filter(Boolean).join(', ')
}

function safeZone(zone) {
  if (!zone) return undefined
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return undefined
  }
}

// A date cell, as in the mail list: "Nov 16, 2026" in the user's time zone.
// display is the display prefs section; locale the UI language tag ($t.tag).
export function formatDate(iso, display = {}, locale = 'en-US') {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(locale || 'en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: safeZone(display.timezone) }).format(d)
}

// The full date and time for the date tooltip, for example
// "Mon, Nov 16, 2026, 10:42 AM PST". hour24 picks the clock.
export function formatDateTitle(iso, display = {}, locale = 'en-US') {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(locale || 'en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hour12: !display.hour24, timeZoneName: 'short', timeZone: safeZone(display.timezone)
  }).format(d)
}

// 512 B, 3.4 KB, 12 MB
export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, bytes | 0)} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}
