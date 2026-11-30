// Sign in with a bare user name. The dev server's Host is 127.0.0.1, so
// the domain comes from NUXT_LOGIN_DOMAIN (playwright.config.js sets it to
// example.com for the fakes).
import { test, expect } from '@playwright/test'
import { E2E_USER, E2E_PASSWORD } from './helpers.js'

const [name, domain] = E2E_USER.split('@')
const LOGIN_DOMAIN = process.env.NUXT_LOGIN_DOMAIN || 'example.com'

test('signs in with a bare user name', async ({ page }) => {
  test.skip(domain !== LOGIN_DOMAIN, `the test user's domain is not ${LOGIN_DOMAIN}`)
  await page.goto('./login')
  await page.getByLabel('User name').fill(name)
  await page.getByLabel('Password').fill(E2E_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page).not.toHaveURL(/\/login$/)
  const session = await (await page.request.get('api/session')).json()
  expect(session.user).toBe(E2E_USER)
})
