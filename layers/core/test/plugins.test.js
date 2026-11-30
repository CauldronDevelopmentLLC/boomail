// @vitest-environment happy-dom
// The Nuxt plugins and the route middleware, run with a hand-made nuxtApp.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { session } from '../stores/session.js'
import { clearStores } from '../stores/reset.js'

const NAMES = ['api', 'i18n', 'toast', 'registry', 'prefs', 'session', 'events', 'theme', 'language', 'brand', 'sidebar']
let plugins, middleware

beforeAll(async () => {
  globalThis.defineNuxtPlugin = p => p
  globalThis.defineNuxtRouteMiddleware = fn => fn
  plugins = {}
  for (const n of NAMES) plugins[n] = (await import(`../plugins/${n}.js`)).default
  middleware = (await import('../middleware/auth.global.js')).default
})

const SUMMARY = { user: 'ann@example.com', displayName: '', idleTimeout: 28800, prefs: { theme: 'boo2', language: 'en', timezone: 'UTC' } }

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function nuxtApp(path = '/') {
  const app = {
    $config: { app: { baseURL: '/boomail/' }, public: {} },
    $router: { currentRoute: { value: { path } }, replace: vi.fn(async p => { app.$router.currentRoute.value.path = p }) },
    hooks: [],
    callHook: vi.fn(async (...a) => { app.hooks.push(a) })
  }
  return app
}

async function install(app) {
  for (const n of NAMES) {
    const r = await plugins[n].setup(app)
    for (const [k, v] of Object.entries(r?.provide || {})) app[`$${k}`] = v
  }
  return app
}

beforeEach(() => {
  clearStores()
  session.checked = false
})

describe('core plugins', () => {
  it('have the names AGENTS.md gives', () => {
    expect(Object.values(plugins).map(p => p.name).sort()).toEqual(
      ['core:api', 'core:brand', 'core:events', 'core:i18n', 'core:language', 'core:prefs', 'core:registry', 'core:session', 'core:sidebar', 'core:theme', 'core:toast'])
    expect(plugins.session.dependsOn).toContain('core:api')
    expect(plugins.events.dependsOn).toContain('core:session')
  })

  it('load the session at startup, start events and apply the theme', async () => {
    const opened = []
    globalThis.EventSource = class {
      constructor(url, opts) { opened.push({ url, opts }); this.readyState = 0 }
      addEventListener() {}
      close() { this.closed = true }
    }
    globalThis.fetch = vi.fn(async url => url.endsWith('/api/session') ? json(200, SUMMARY) : json(200, { display: { theme: 'boo2' } }))
    const app = await install(nuxtApp())
    expect(app.$session.loggedIn).toBe(true)
    expect(app.$prefs.loaded).toBe(true)
    expect(opened).toEqual([{ url: '/boomail/api/events', opts: { withCredentials: true } }])
    expect(document.documentElement.getAttribute('data-theme')).toBe('boo2')
    expect(app.hooks).toContainEqual(['boomail:theme', 'boo2'])
    expect(app.$t('core.signIn')).toBe('Sign in')
    expect(document.title).toBe('BooMail')
    expect(typeof app.$toast).toBe('function')
    expect(typeof app.$registry.registerNav).toBe('function')

    // Any 401 clears the stores and replaces the route with /login.
    globalThis.fetch = vi.fn(async () => json(401, { error: { code: 'AUTH_REQUIRED', message: 'Please sign in.' } }))
    await expect(app.$api.folders.list({})).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    expect(app.$session.loggedIn).toBe(false)
    expect(app.$router.replace).toHaveBeenCalledWith('/login')
    expect(app.hooks).toContainEqual(['boomail:signout'])
    await nextTick()
    expect(app.$events.connected).toBe(false)
  })

  it('follow display.language after login and remember it for the login page', async () => {
    globalThis.EventSource = class { addEventListener() {} close() {} }
    localStorage.clear()
    globalThis.fetch = vi.fn(async url => url.endsWith('/api/session')
      ? json(200, { ...SUMMARY, prefs: { ...SUMMARY.prefs, language: 'de' } })
      : json(200, { display: { theme: 'boo2', language: 'de' } }))
    const app = await install(nuxtApp())
    expect(app.$t.locale).toBe('de')
    expect(document.documentElement.getAttribute('lang')).toBe('de')
    expect(localStorage.getItem('boomail.language')).toBe('de')
    app.$t.locale = 'en'
    document.documentElement.setAttribute('lang', 'en')
    localStorage.clear()
  })

  it('start signed out without a redirect', async () => {
    globalThis.fetch = vi.fn(async () => json(401, { error: { code: 'AUTH_REQUIRED', message: 'Please sign in.' } }))
    const app = await install(nuxtApp('/login'))
    expect(app.$session.loggedIn).toBe(false)
    expect(app.$router.replace).not.toHaveBeenCalled()
  })
})

describe('route middleware', () => {
  const run = async (loggedIn, path) => {
    globalThis.useNuxtApp = () => ({ $session: { ready: async () => loggedIn } })
    globalThis.navigateTo = vi.fn((to, opts) => ({ to, opts }))
    return middleware({ path })
  }

  it('sends signed-out users to /login with replace', async () => {
    expect(await run(false, '/')).toEqual({ to: '/login', opts: { replace: true } })
    expect(await run(false, '/login')).toBeUndefined()
  })

  it('sends signed-in users from /login to the mail view', async () => {
    expect(await run(true, '/login')).toEqual({ to: '/', opts: { replace: true } })
    expect(await run(true, '/folders')).toBeUndefined()
  })
})
