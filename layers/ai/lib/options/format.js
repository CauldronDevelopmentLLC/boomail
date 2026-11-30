// Number, size and price texts for Options › AI. t is this.$t; tag is
// this.$t.tag (a BCP-47 tag for Intl).

export const byteSize = text => new TextEncoder().encode(text || '').length

export function sizeText(t, n) {
  if (n < 1024) return t('ai.options.bytes', { n })
  const kb = n / 1024
  return t('ai.options.kb', { n: new Intl.NumberFormat(t.tag || 'en', { maximumFractionDigits: kb < 10 ? 1 : 0 }).format(kb) })
}

export function numberText(tag, n) {
  return new Intl.NumberFormat(tag || 'en').format(n)
}

// US dollars: cents for a dollar or more, up to 4 decimals below that.
export function usdText(tag, v) {
  if (v === null || v === undefined) return '–'
  const small = v !== 0 && Math.abs(v) < 1
  return new Intl.NumberFormat(tag || 'en', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: small ? 4 : 2
  }).format(v)
}

// "November 2026" for 'YYYY-MM', in UTC.
export function monthText(tag, month) {
  const [y, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat(tag || 'en', { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)))
}

export function dateText(tag, iso) {
  return new Intl.DateTimeFormat(tag || 'en', { dateStyle: 'medium' }).format(new Date(iso))
}
