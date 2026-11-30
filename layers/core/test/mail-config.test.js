// Mail service defaults: IMAP 127.0.0.1:143, ManageSieve 127.0.0.1:4190 and
// the loopback-only Postfix submission service 127.0.0.1:10587, all without TLS.
import { describe, it, expect } from 'vitest'
import { adapterConfig } from '../server/lib/config.js'
import { DEFAULT_CONFIG, imapOptions, smtpOptions, sieveOptions } from '../server/adapters/real/config.js'
import layerConfig from '../nuxt.config.js'

describe('mail defaults', () => {
  it('real adapters default to loopback without TLS', () => {
    expect(DEFAULT_CONFIG.imap).toMatchObject({ host: '127.0.0.1', port: 143, secure: false, starttls: false })
    expect(DEFAULT_CONFIG.smtp).toEqual({ host: '127.0.0.1', port: 10587, starttls: false, name: 'localhost' })
    expect(DEFAULT_CONFIG.sieve).toMatchObject({ host: '127.0.0.1', port: 4190, starttls: false })
  })

  it('runtime config defaults match', () => {
    expect(layerConfig.runtimeConfig.mail).toEqual({
      imapHost: '127.0.0.1', imapPort: 143,
      smtpHost: '127.0.0.1', smtpPort: 10587, smtpStarttls: false,
      sieveHost: '127.0.0.1', sievePort: 4190
    })
  })

  it('the runtime defaults reach the adapters unchanged', () => {
    const c = adapterConfig(layerConfig.runtimeConfig.mail)
    expect(smtpOptions(c)).toMatchObject({ host: '127.0.0.1', port: 10587, starttls: false, name: 'localhost' })
    expect(imapOptions(c)).toMatchObject({ host: '127.0.0.1', port: 143, starttls: false })
    expect(sieveOptions(c)).toMatchObject({ host: '127.0.0.1', port: 4190, starttls: false })
  })
})

describe('branding', () => {
  it('the default app name is BooMail', () => {
    expect(layerConfig.runtimeConfig.public.appName).toBe(process.env.BOOMAIL_APP_NAME || 'BooMail')
  })
})

describe('adapterConfig', () => {
  it('maps the flat runtime keys to sections', () => {
    expect(adapterConfig({ imapHost: 'h', imapPort: '993', smtpPort: '587', smtpStarttls: 'true', sievePort: 4190 })).toEqual({
      imap: { host: 'h', port: 993 },
      smtp: { port: 587, starttls: true },
      sieve: { port: 4190 }
    })
    expect(adapterConfig({ smtpStarttls: false }).smtp.starttls).toBe(false)
    expect(adapterConfig({ smtpStarttls: '0' }).smtp.starttls).toBe(false)
  })

  it('passes nested sections and other keys through, and skips empty values', () => {
    expect(adapterConfig({ smtp: { tls: { servername: 'x' } }, smtpPort: 25, fixturesDir: '/f', imapHost: '' })).toEqual({
      smtp: { tls: { servername: 'x' }, port: 25 }, fixturesDir: '/f'
    })
    expect(adapterConfig(undefined)).toEqual({})
  })
})
