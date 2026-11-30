// Core server settings, from Nuxt runtime config (layers/core/nuxt.config.js).
// Tests call setConfig() to point core at temp directories.

let overrides = null

const DEFAULTS = {
  backend: 'fake',
  dataDir: '/var/lib/boomail',
  uploadDir: '/var/spool/boomail/upload',
  cookieSecure: true,
  trustProxy: true,
  authLog: '',
  loginDomain: '',
  baseURL: '/boomail/',
  mail: {},
  // Phase 4: the AI site file and the server secret the AI keys are
  // encrypted with (plan #ai-storage).
  aiSiteFile: '/etc/boomail/ai.json',
  aiSecretFile: '/etc/boomail/secret'
}

function runtime() {
  try {
    // Nitro auto-imports useRuntimeConfig. Vitest puts a stub on globalThis.
    return typeof useRuntimeConfig === 'function' ? useRuntimeConfig() || {} : {}
  } catch {
    return {}
  }
}

export function getConfig() {
  const rc = runtime()
  const c = {
    ...DEFAULTS,
    ...pick(rc, ['backend', 'dataDir', 'uploadDir', 'cookieSecure', 'trustProxy', 'authLog', 'mail', 'loginDomain', 'aiSiteFile', 'aiSecretFile']),
    baseURL: rc.app?.baseURL || process.env.NUXT_APP_BASE_URL || DEFAULTS.baseURL,
    ...(overrides || {})
  }
  if (process.env.BOOMAIL_BACKEND && !overrides?.backend) c.backend = process.env.BOOMAIL_BACKEND
  if (c.backend !== 'real' && c.backend !== 'fake') throw new Error(`BOOMAIL_BACKEND must be real or fake, not ${c.backend}.`)
  return c
}

// Runtime config mail keys (imapHost, smtpPort, smtpStarttls, ...) -> the
// adapter config { imap, smtp, sieve } (server/adapters/real/config.js).
// Keys that are not set keep the adapter defaults. Nested sections given
// directly (imap, smtp, sieve, folders, fixturesDir, ...) pass through.
const SECTIONS = ['imap', 'smtp', 'sieve', 'folders']

export function adapterConfig(mail = {}) {
  const FLAT = {
    imapHost: ['imap', 'host'], imapPort: ['imap', 'port'],
    smtpHost: ['smtp', 'host'], smtpPort: ['smtp', 'port'], smtpStarttls: ['smtp', 'starttls'],
    sieveHost: ['sieve', 'host'], sievePort: ['sieve', 'port']
  }
  const out = {}
  for (const [k, v] of Object.entries(mail || {})) {
    if (v === undefined || v === '' || v === null) continue
    const to = FLAT[k]
    if (!to) {
      out[k] = SECTIONS.includes(k) && v && typeof v === 'object' ? { ...(out[k] || {}), ...v } : v
      continue
    }
    const [section, key] = to
    let value = v
    if (key === 'port') value = Number(v)
    if (key === 'starttls') value = v === true || v === 'true' || v === '1' || v === 1
    out[section] = { ...(out[section] || {}), [key]: value }
  }
  return out
}

export function setConfig(o) {
  overrides = o ? { ...o } : null
}

function pick(o, keys) {
  const out = {}
  for (const k of keys) if (o[k] !== undefined && o[k] !== '') out[k] = o[k]
  return out
}
