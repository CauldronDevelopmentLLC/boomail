// All mail with one address or domain: from the reader's History button,
// sent and received from every folder, newest first; a domain in the box
// shows everyone at it. Runs on the fake backend: test@example.com has mail from
// Ann in INBOX and a reply to her in Sent.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

test('History lists all mail with the sender, both ways, newest first', async ({ page }) => {
  await login(page)
  const api = async who => (await page.request.get(`api/search/with?who=${encodeURIComponent(who)}&size=50`)).json()
  const ann = await api('ann@example.com')
  expect(ann.messages.some(m => m.incoming)).toBe(true)
  expect(ann.messages.some(m => !m.incoming)).toBe(true)
  const dates = ann.messages.map(m => m.date)
  expect(dates).toEqual([...dates].sort().reverse())

  const inbox = (await (await page.request.get('api/messages?folder=INBOX&size=500')).json()).messages
  const fromAnn = inbox.find(m => m.from.some(a => a.address === 'ann@example.com'))
  await page.goto(`./message?folder=INBOX&uid=${fromAnn.uid}`)
  await page.locator('.reader-pane').getByRole('toolbar').getByRole('button', { name: 'History' }).click()
  await expect(page).toHaveURL(/\/with\?who=ann%40example\.com$/)
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
  await expect(page.getByLabel('Address or domain')).toHaveValue('ann@example.com')
  await expect(page.locator('.with-page__form [title="Address or domain"]')).toBeVisible()
  // No Show button and no address or domain buttons.
  await expect(page.locator('.with-page__form .bm-button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^(Show|Only |Everyone at )/ })).toHaveCount(0)

  const rows = page.locator('.search-row')
  await expect(rows).toHaveCount(ann.messages.length)
  await expect(page.locator('.search-row__dir')).toHaveText(ann.messages.map(m => (m.incoming ? '←' : '→')))
  await expect(page.locator('.search-row__folder').filter({ hasText: 'Sent' })).not.toHaveCount(0)

  // The whole domain: at least as many.
  const domain = await api('@example.com')
  await page.getByLabel('Address or domain').fill('@example.com')
  await page.getByLabel('Address or domain').press('Enter')
  await expect(page).toHaveURL(/\/with\?who=%40example\.com$/)
  await expect(rows).toHaveCount(domain.messages.length)
  expect(domain.total).toBeGreaterThanOrEqual(ann.total)

  // Open the sent one, then come back.
  const sent = ann.messages.find(m => !m.incoming)
  await page.goBack()
  await page.locator('.search-row__link').getByText(sent.subject, { exact: true }).first().click()
  await expect(page).toHaveURL(new RegExp(`/message\\?folder=${sent.folder.replace('.', '\\.')}&uid=${sent.uid}$`))
  await page.goBack()
  await expect(rows).toHaveCount(ann.messages.length)
})

test('says what is wrong with a bad address', async ({ page }) => {
  await login(page)
  await page.goto('./with')
  await page.getByLabel('Address or domain').fill('nobody')
  await page.getByLabel('Address or domain').press('Enter')
  await expect(page.getByText('Enter an email address or a domain such as example.com.')).toBeVisible()
})
