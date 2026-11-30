// The app loads on the fake backends.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

test('the app loads', async ({ page }) => {
  const res = await page.goto('./')
  expect(res.ok()).toBe(true)
  await expect(page).toHaveTitle(/BooMail/)
})

test('the app page has no body margin and no page scrollbar', async ({ page }) => {
  await login(page)
  await page.goto('./')
  // In dev, global styles are injected by script after the first paint.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).margin)).toBe('0px')
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/system-ui/)
  const scroll = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)
  expect(scroll).toBeLessThanOrEqual(0)
})
