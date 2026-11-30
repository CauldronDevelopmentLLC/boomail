// The Folders section of Options on the fake backend: create, subscribe,
// rename, sizes, name check, delete, the special folder lock, display
// settings that persist, and the redirect from the old /folders URL.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const row = (page, name) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })

test.beforeEach(async ({ page }) => {
  await login(page)
})

test('manage folders', async ({ page }) => {
  const name = `E2E ${Date.now()}`
  const renamed = `${name} B`
  await page.goto('options/folders')
  await expect(page.getByRole('tab', { name: 'Folders' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'All folders' })).toBeVisible()

  // Special folders cannot be renamed or deleted.
  const inbox = row(page, 'INBOX')
  await expect(inbox.getByRole('button', { name: 'Special folders cannot be renamed or deleted.' }).first()).toBeDisabled()

  // Create.
  await page.getByRole('button', { name: 'New folder' }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, name)).toBeVisible()

  // Sizes arrive after the tree.
  await expect(page.getByText('Counting sizes')).toBeHidden()
  await expect(row(page, name).getByRole('cell').nth(2)).toHaveText('0 B')

  // Unsubscribe and subscribe again.
  await row(page, name).getByRole('button', { name: `Unsubscribe from ${name}` }).click()
  await expect(row(page, name).getByRole('button', { name: `Subscribe to ${name}` })).toBeVisible()
  await row(page, name).getByRole('button', { name: `Subscribe to ${name}` }).click()
  await expect(row(page, name).getByRole('button', { name: `Unsubscribe from ${name}` })).toBeVisible()

  // Rename.
  await row(page, name).getByRole('button', { name: `Rename ${name}` }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(renamed)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, renamed)).toBeVisible()
  await expect(row(page, name)).toHaveCount(0)

  // A name with the delimiter is refused in the dialog.
  await page.getByRole('button', { name: 'New folder' }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('a.b')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByText(/cannot contain/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  // Delete with its subfolders after a confirm.
  await row(page, renamed).getByRole('button', { name: `Delete ${renamed}` }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('You cannot undo this.')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, renamed)).toHaveCount(0)
})

// Reads and writes the whole prefs document through the API.
async function getPrefs(page) {
  const res = await page.request.get('api/prefs', { headers: { 'X-Boomail': '1' } })
  expect(res.ok()).toBe(true)
  return res.json()
}
async function putPrefs(page, prefs) {
  const res = await page.request.put('api/prefs', { headers: { 'X-Boomail': '1' }, data: prefs })
  expect(res.ok()).toBe(true)
}
// Waits for the PUT /api/prefs that action starts.
async function saved(page, action) {
  const done = page.waitForResponse(r => r.url().endsWith('/api/prefs') && r.request().method() === 'PUT')
  await action()
  expect((await done).ok()).toBe(true)
}

test('display settings persist after a reload', async ({ page }) => {
  // Start from a known state, whatever earlier runs left, and put it back after.
  const original = await getPrefs(page)
  const clean = structuredClone(original)
  clean.list.threadFolders = []
  clean.folders.collapsed = []
  clean.folders.unseenNotify = 'all'
  clean.folders.unseenType = 'unseen'
  await putPrefs(page, clean)
  try {
    await page.goto('options/folders')
    const sent = row(page, 'Sent')
    const inbox = row(page, 'INBOX')
    const count = page.getByLabel('Count to show')

    // Turn on, then check after a reload.
    await saved(page, () => sent.getByRole('button', { name: 'Show Sent as threads' }).click())
    await expect(sent.getByRole('button', { name: 'Stop showing Sent as threads' })).toHaveAttribute('aria-pressed', 'true')
    await expect(inbox.getByRole('button', { name: /in the folder list/ })).toHaveCount(0)
    await saved(page, () => count.selectOption({ label: 'Unseen and total' }))

    await page.reload()
    await expect(sent.getByRole('button', { name: 'Stop showing Sent as threads' })).toHaveAttribute('aria-pressed', 'true')
    await expect(count.locator('option:checked')).toHaveText('Unseen and total')

    // Turn off, then check after a reload.
    await saved(page, () => sent.getByRole('button', { name: 'Stop showing Sent as threads' }).click())
    await saved(page, () => count.selectOption({ label: 'Unseen only' }))

    await page.reload()
    await expect(sent.getByRole('button', { name: 'Show Sent as threads' })).not.toHaveAttribute('aria-pressed', 'true')
    await expect(count.locator('option:checked')).toHaveText('Unseen only')
    const after = await getPrefs(page)
    expect(after.list.threadFolders).toEqual([])
    expect(after.folders.collapsed).toEqual([])
  } finally {
    await putPrefs(page, original)
  }
})

test('the old /folders URL opens the Folders section of Options', async ({ page }) => {
  await page.goto('folders')
  await expect(page).toHaveURL(/\/options\/folders$/)
  await expect(page.getByRole('button', { name: 'New folder' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Folders', exact: true })).toHaveCount(0)
})
