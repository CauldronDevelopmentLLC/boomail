// A tab notices on its own that its session is gone, as after a server
// restart (sessions live in memory): the event stream is refused with 401,
// and the client checks the session and goes to the login page without a
// click.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

test('goes to the login page by itself when the session is gone', async ({ page }) => {
  test.setTimeout(60000)
  // The stream is refused, as a restarted server refuses an unknown session.
  await page.route('**/api/events', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"AUTH_REQUIRED","message":"Sign in."}' }))
  await login(page)
  await page.goto('./')
  await expect(page.locator('.message-list')).toBeVisible()

  // The session ends on the server (here by a logout from elsewhere).
  const res = await page.request.post('api/auth/logout', { headers: { 'x-boomail': '1' } })
  expect(res.ok()).toBe(true)

  // No click: the next stream retry finds the session gone.
  await expect(page).toHaveURL(/\/login/, { timeout: 30000 })
})
