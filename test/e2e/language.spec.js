// The Language setting (Options → General): switching to Deutsch changes the
// top bar and <html lang> at once, without a reload; it survives a reload
// and the login page remembers it. Switched back to English at the end so
// the test can run again.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'
import en from '../../layers/core/messages/en.js'
import de from '../../layers/core/messages/de.js'
import composeEn from '../../layers/compose/messages.js'
import composeDe from '../../layers/compose/messages.de.js'
import optionsEn from '../../layers/options/messages.js'
import optionsDe from '../../layers/options/messages.de.js'

// The German text. Every key is translated (scripts/messages.test.js).
const german = (deFile, enFile, key) => {
  expect(deFile[key], `${key} is translated`).toBeTruthy()
  expect(deFile[key], `${key} differs from English`).not.toBe(enFile[key])
  return deFile[key]
}

// The kit select's option values are indexes; pick by the language's own name.
const NAMES = { en: 'English', de: 'Deutsch' }

async function setLanguage(page, code) {
  const select = page.locator('.language select')
  await select.selectOption({ label: NAMES[code] })
  await expect(page.locator('html')).toHaveAttribute('lang', code)
  await expect(select).toBeEnabled()
  await expect(select.locator('option:checked')).toHaveText(NAMES[code])
}

// Starts from English even when an earlier run stopped half way.
async function english(page) {
  const doc = await (await page.request.get('api/prefs')).json()
  if (doc.display?.language === 'en') return
  doc.display = { ...doc.display, language: 'en' }
  const put = await page.request.put('api/prefs', { headers: { 'X-Boomail': '1' }, data: doc })
  expect(put.ok()).toBe(true)
}

test('switches the UI to German and back without a reload', async ({ page }) => {
  await login(page)
  await english(page)
  await page.goto('./options/general')
  await expect(page.locator('.language select')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const topBar = page.locator('header.top-bar')
  await expect(topBar.getByRole('button', { name: en.signOut })).toBeVisible()

  // No reload: a marker on window survives the switch.
  await page.evaluate(() => { window.__noReload = true })
  await setLanguage(page, 'de')
  const signOut = german(de, en, 'signOut')
  const compose = german(composeDe, composeEn, 'nav')
  const language = german(optionsDe, optionsEn, 'language')
  await expect(topBar.getByRole('button', { name: signOut })).toBeVisible()
  await expect(topBar.locator('[data-nav="compose"]')).toHaveText(compose)
  await expect(page.locator('.language .bm-field__label, .language label').first()).toContainText(language)
  expect(await page.evaluate(() => window.__noReload)).toBe(true)

  // A reload keeps it.
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(topBar.getByRole('button', { name: signOut })).toBeVisible()
  await expect(page.locator('.language select option:checked')).toHaveText('Deutsch')

  // Signed out, the login page stays German (remembered in this browser).
  await topBar.getByRole('button', { name: signOut }).click()
  await expect(page).toHaveURL(/\/login/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('heading', { name: german(de, en, 'signIn') })).toBeVisible()

  // Back to English.
  await login(page)
  await page.goto('./options/general')
  await setLanguage(page, 'en')
  await expect(topBar.getByRole('button', { name: en.signOut })).toBeVisible()
  await expect(topBar.locator('[data-nav="compose"]')).toHaveText(composeEn.nav)
})
