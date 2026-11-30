// Shared Playwright helpers. The fake backend accepts this account.
import { expect } from '@playwright/test'

export const E2E_USER = process.env.BOOMAIL_E2E_USER || 'test@example.com'
export const E2E_PASSWORD = process.env.BOOMAIL_E2E_PASSWORD || 'test'
// A theme id from layers/themes/themes/*.json (light, dark, boo2, dompie, ...).
// When set, every spec runs in that theme.
export const E2E_THEME = process.env.BOOMAIL_E2E_THEME || ''

// Signs in through the API (with the X-Boomail header) so the browser has a
// session cookie. Use page.request so the cookie lands in the page context.
// Then applies BOOMAIL_E2E_THEME.
export async function login(page, { user = E2E_USER, password = E2E_PASSWORD } = {}) {
  const res = await page.request.post('api/auth/login', { headers: { 'X-Boomail': '1' }, data: { email: user, password } })
  if (!res.ok()) throw new Error(`login failed: ${res.status()} ${await res.text()}`)
  await applyTheme(page)
  return res
}

// Saves BOOMAIL_E2E_THEME as display.theme for the signed-in user, loads the
// app and checks <html data-theme>. Does nothing when the variable is unset.
// Specs that sign in through the form call this after signing in.
export async function applyTheme(page) {
  if (!E2E_THEME) return
  const doc = await (await page.request.get('api/prefs')).json()
  if (doc.display?.theme !== E2E_THEME) {
    doc.display = { ...doc.display, theme: E2E_THEME }
    const put = await page.request.put('api/prefs', { headers: { 'X-Boomail': '1' }, data: doc })
    expect(put.ok(), `set theme ${E2E_THEME}: ${put.status()}`).toBe(true)
  }
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('data-theme', E2E_THEME)
}
