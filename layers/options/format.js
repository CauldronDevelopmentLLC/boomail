// Small helpers for the options panels.

const FALLBACK_ZONES = [
  'UTC', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York',
  'America/Anchorage', 'Pacific/Honolulu', 'Europe/London', 'Europe/Amsterdam', 'Europe/Berlin',
  'Asia/Tokyo', 'Australia/Sydney'
]

// Every IANA time zone the browser knows, plus the current value if missing.
export function timeZones(current) {
  let zones = FALLBACK_ZONES
  try {
    if (typeof Intl.supportedValuesOf === 'function') zones = Intl.supportedValuesOf('timeZone')
  } catch {
    // Old browser: keep the short list.
  }
  const out = [...zones]
  if (!out.includes('UTC')) out.unshift('UTC')
  if (current && !out.includes(current)) out.unshift(current)
  return out
}

// Time zone cities per UI language (Unicode CLDR; tools/tz/build-cities.js).
// Loaded on demand: only the Options page needs them.
const CITY_FILES = {
  en: () => import('./tz/cities.en.js'),
  de: () => import('./tz/cities.de.js'),
  it: () => import('./tz/cities.it.js'),
  ka: () => import('./tz/cities.ka.js'),
  fi: () => import('./tz/cities.fi.js'),
  zh: () => import('./tz/cities.zh.js')
}

export async function loadZoneCities(lang) {
  const load = CITY_FILES[lang] || CITY_FILES.en
  return (await load()).default
}

// The zone's name in the language, such as Pacific Time or 北美太平洋时间
// (the browser's own translation), or '' when the browser has none.
//
// A browser without the language's data (some lack Georgian) would answer
// in English; then there is no name, and the label is the city alone.
function zoneName(zone, tag, when) {
  try {
    if (!Intl.DateTimeFormat.supportedLocalesOf([tag]).length) return ''
    const part = new Intl.DateTimeFormat(tag, { timeZone: zone, timeZoneName: 'longGeneric' })
      .formatToParts(when).find(p => p.type === 'timeZoneName')
    return part ? part.value : ''
  } catch {
    return ''
  }
}

// One time zone as "City (zone name)" in the UI language: Tiflis
// (Georgische Normalzeit). cities: loadZoneCities(lang); a zone it lacks
// uses the last part of its id (America/Los_Angeles -> Los Angeles).
// Zones without a city (UTC, Etc/GMT+5) show the zone name alone.
export function zoneLabel(zone, { tag = 'en', cities = {}, when = new Date() } = {}) {
  if (zone === 'UTC' || zone === 'Etc/UTC') return 'UTC'
  const name = zoneName(zone, tag, when)
  if (zone.startsWith('Etc/')) return name || zone
  const city = cities[zone] || zone.split('/').pop().replace(/_/g, ' ')
  if (!name || name === city) return city
  return /^zh\b/.test(tag) ? `${city}（${name}）` : `${city} (${name})`
}

// The zone select's options, sorted by label in the language's own order,
// with UTC first.
export function zoneOptions(zones, { tag = 'en', cities = {}, when = new Date() } = {}) {
  const collator = new Intl.Collator(tag)
  const opts = zones.map(value => ({ value, label: zoneLabel(value, { tag, cities, when }) }))
  return opts.sort((a, b) => (a.label === 'UTC' ? -1 : b.label === 'UTC' ? 1 : collator.compare(a.label, b.label)))
}

const SAMPLE = new Date(2026, 10, 15)

// The sample date 15 November 2026 in one of the display.dateFormat styles.
// locale: the UI language tag; in English, locale means the browser's format.
export function dateExample(format, date = SAMPLE, locale = 'en') {
  const d = String(date.getDate()).padStart(2, '0')
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const y = date.getFullYear()
  if (format === 'mdy') return `${m}/${d}/${y}`
  if (format === 'dmy') return `${d}/${m}/${y}`
  if (format === 'ymd') return `${y}-${m}-${d}`
  return date.toLocaleDateString(locale && locale !== 'en' ? locale : undefined)
}

// Columns in display order: the shown ones in their saved order, then the rest.
export function columnRows(all, shown) {
  const rows = shown.filter(c => all.includes(c)).map(id => ({ id, shown: true }))
  for (const id of all) if (!shown.includes(id)) rows.push({ id, shown: false })
  return rows
}
