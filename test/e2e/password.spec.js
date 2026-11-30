// Password: change the password in Options.
// On the fake backend the change lives in server memory only; a new login
// still uses the fake password. When the login password meets the policy
// (8 or more characters, as on staging), the test changes it back at the end.

import { test, expect } from '@playwright/test'
import { login, E2E_PASSWORD as PASSWORD } from './helpers.js'

const NEXT = `pw-${Date.now().toString(36)}-e2e`
test('change the password in Options', async ({ page }) => {
  await login(page)
  await page.goto('options/password')

  const current = page.getByLabel('Current password')
  const next = page.getByLabel('New password', { exact: true })
  const confirm = page.getByLabel('Confirm new password')
  const submit = page.getByRole('button', { name: 'Change password' })
  await expect(current).toBeVisible()

  // The form checks the new password before it sends.
  await current.fill(PASSWORD)
  await next.fill('short')
  await confirm.fill('short')
  await submit.click()
  await expect(page.getByText('Use at least 8 characters.')).toBeVisible()

  await next.fill(NEXT)
  await confirm.fill(`${NEXT}x`)
  await submit.click()
  await expect(page.getByText('The passwords do not match.')).toBeVisible()

  // Change it.
  await confirm.fill(NEXT)
  await submit.click()
  await expect(page.getByRole('status').filter({ hasText: 'Password changed.' }).first()).toBeVisible()
  await expect(current).toHaveValue('')

  // The old password no longer counts as the current one.
  await current.fill(PASSWORD)
  await next.fill(`${NEXT}-2`)
  await confirm.fill(`${NEXT}-2`)
  await submit.click()
  await expect(page.getByText('The current password is wrong.')).toBeVisible()

  // Change it back, when the old password meets the policy.
  if (PASSWORD.length < 8) return
  await current.fill(NEXT)
  await next.fill(PASSWORD)
  await confirm.fill(PASSWORD)
  await submit.click()
  await expect(current).toHaveValue('')
  await expect(page.getByText('The current password is wrong.')).toHaveCount(0)
})

test('the password route needs a session', async ({ request }) => {
  const res = await request.post('api/password', {
    headers: { 'X-Boomail': '1' },
    data: { current: 'whatever-1', next: 'whatever-2' }
  })
  expect(res.status()).toBe(401)
  expect((await res.json()).error.code).toBe('AUTH_REQUIRED')
})
