// Options › Safe senders on the fake backend: the people the user wrote to
// come in by themselves (a scan of Sent after login, and each send), the
// user's own list saves and comes back, and a bad entry is named.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const contacts = page => page.locator('.contact-list li')

test('lists the people you wrote to, adds new ones on send, and saves your own list', async ({ page }) => {
  test.setTimeout(60000)
  await login(page)
  // The scan of Sent starts a few seconds after login. test@example.com wrote to Ann.
  await expect.poll(async () => (await (await page.request.get('api/filters/safe')).json()).contacts, { timeout: 20000 })
    .toContain('ann@example.com')

  // A send adds its recipients.
  const to = `zed${Date.now()}@example.net`
  await page.goto('./compose?mode=new')
  await page.getByLabel('To', { exact: true }).fill(to)
  await page.getByLabel('Subject', { exact: true }).fill('Hello Zed')
  await page.getByLabel('Message', { exact: true }).fill('Hi.\n')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()
  await expect.poll(async () => (await (await page.request.get('api/filters/safe')).json()).contacts).toContain(to)

  await page.goto('./options/safe')
  await expect(page.getByRole('tab', { name: 'Safe senders' })).toHaveAttribute('aria-selected', 'true')
  await expect(contacts(page).filter({ hasText: 'ann@example.com' })).toHaveCount(1)
  await expect(contacts(page).filter({ hasText: to })).toHaveCount(1)

  // A bad line is named; nothing is saved.
  const box = page.getByLabel('Addresses and domains')
  await box.fill('Example.org\nnot an address')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('"not an address" is not an email address or a domain.').first()).toBeVisible()

  // Your own list, and removing a contact, save together.
  await box.fill('Example.org\nBo <BO@example.com>')
  await contacts(page).filter({ hasText: to }).getByRole('button', { name: `Remove ${to}` }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Safe senders saved.')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Addresses and domains')).toHaveValue('@example.org\nbo@example.com')
  await expect(contacts(page).filter({ hasText: to })).toHaveCount(0)

  // Clean up for other specs.
  await page.getByLabel('Addresses and domains').fill('')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Safe senders saved.')).toBeVisible()
})
