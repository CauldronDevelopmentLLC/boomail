// Small color helpers for theme files: #rgb, #rrggbb and #rrggbbaa only.

export function parseHex(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(hex).trim())
  if (!m) throw new Error(`Not a hex color: ${hex}`)
  let h = m[1].toLowerCase()
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
  }
}

const byte = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')

export function toHex({ r, g, b, a = 1 }) {
  return `#${byte(r)}${byte(g)}${byte(b)}${a < 1 ? byte(a * 255) : ''}`
}

// Lowercase #rrggbb (or #rrggbbaa).
export const normalizeHex = hex => toHex(parseHex(hex))

// WCAG 2 relative luminance.
export function luminance(hex) {
  const { r, g, b } = parseHex(hex)
  const lin = v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

// WCAG 2 contrast ratio, 1 to 21.
export function contrastRatio(a, b) {
  const la = luminance(a), lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// Mix a toward b. t = 0 gives a, t = 1 gives b.
export function mix(a, b, t) {
  const x = parseHex(a), y = parseHex(b)
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t })
}

export function withAlpha(hex, alpha) {
  return toHex({ ...parseHex(hex), a: alpha })
}
