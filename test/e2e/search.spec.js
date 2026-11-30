// Search on the fake backend: filter the message list from the box in its
// toolbar as you type, open the advanced form, page through the results with
// the page in the URL, open a message in the message view and come back.
//
// BOOMAIL_E2E_SEARCH is a word that matches at least one fake message.

import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const WORD = process.env.BOOMAIL_E2E_SEARCH || 'e'
// jo has 20 messages in INBOX, enough for two pages.
const LIST_USER = process.env.BOOMAIL_E2E_LIST_USER || 'jo@example.com'
const LIST_PASSWORD = process.env.BOOMAIL_E2E_LIST_PASSWORD || 'boo'

test.describe('search', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('the list toolbar box filters the open folder as you type, across every page', async ({ page }) => {
    // jo's INBOX holds 20 messages: two pages at the smallest page size.
    await login(page, { user: LIST_USER, password: LIST_PASSWORD })
    const api = (method, path, data) => page.request[method](path, { headers: { 'X-Boomail': '1' }, data })
    const prefs = await (await page.request.get('api/prefs')).json()
    const oldSize = prefs.display.pageSize
    const setSize = async size => {
      const doc = await (await page.request.get('api/prefs')).json()
      doc.display.pageSize = size
      expect((await api('put', 'api/prefs', doc)).ok()).toBe(true)
    }
    const { field, dir } = prefs.list.sort
    const listed = async (extra = '') => (await (await page.request.get(`api/messages?folder=INBOX&sort=${field}&dir=${dir}&size=10${extra}`)).json())
    await setSize(10)
    try {
      const all = await listed()
      expect(all.total).toBeGreaterThan(10)
      // A message on the last page, matched by its whole subject.
      const last = (await listed(`&page=${Math.ceil(all.total / 10)}`)).messages.at(-1)
      const q = last.subject
      const matches = (await listed(`&q=${encodeURIComponent(q)}`)).total
      expect(matches).toBeGreaterThan(0)

      await page.goto('./?folder=INBOX')
      const rows = page.locator('.message-list .row')
      const range = page.locator('.list-pager .range')
      await expect(range).toHaveText(`1–10 of ${all.total}`)
      await expect(rows.filter({ hasText: q })).toHaveCount(0)
      await expect(page.locator('header').getByRole('searchbox')).toHaveCount(0)

      const box = page.getByRole('toolbar').getByLabel('Search INBOX')
      const filtered = page.waitForRequest(r => r.url().includes('/api/messages?') && new URL(r.url()).searchParams.get('q') === q)
      await box.pressSequentially(q, { delay: 10 })
      await filtered
      await expect(rows.filter({ hasText: q }).first()).toBeVisible()
      await expect(range).toHaveText(`1–${Math.min(10, matches)} of ${matches}`)
      // No search page: the list filters in place.
      await expect(page).toHaveURL(/\?folder=INBOX$/)
      await box.press('Enter')
      await expect(page).toHaveURL(/\?folder=INBOX$/)

      // Clearing the box brings the whole folder back.
      await box.fill('')
      await expect(range).toHaveText(`1–10 of ${all.total}`)
      await expect(rows).toHaveCount(10)
    } finally {
      await setSize(oldSize)
    }
  })

  test('the box filters another open folder and says when nothing matches', async ({ page }) => {
    await page.goto('./?folder=INBOX.Sent')
    const box = page.getByRole('toolbar').getByLabel('Search Sent')
    await expect(box).toBeVisible()
    await box.fill('thanks')
    const rows = page.locator('.message-list .row')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Thanks')
    await box.fill('no-message-matches-this-zq9')
    await expect(page.getByText('No subject, sender or recipient here contains “no-message-matches-this-zq9”.')).toBeVisible()
    await box.fill('')
    await expect(rows.first()).toBeVisible()
  })

  test('a click on a folder in the folder pane clears the box and shows all its mail', async ({ page }) => {
    await page.goto('./?folder=INBOX.Sent')
    const rows = page.locator('.message-list .row')
    await expect(rows.first()).toBeVisible()
    const all = await rows.count()
    const sentBox = page.getByRole('toolbar').getByLabel('Search Sent')
    await sentBox.fill('no-message-matches-this-zq9')
    await expect(rows).toHaveCount(0)

    // Another folder: its whole list, and an empty box.
    await page.locator('.folder-tree li[data-path="INBOX"] a').click()
    const inboxBox = page.getByRole('toolbar').getByLabel('Search INBOX')
    await expect(inboxBox).toHaveValue('')
    await expect(rows.first()).toBeVisible()

    // Back to Sent by the folder pane: the old filter is gone too.
    await page.locator('.folder-tree li[data-path="INBOX.Sent"] a').click()
    await expect(sentBox).toHaveValue('')
    await expect(rows).toHaveCount(all)

    // The open folder itself: a click clears its box.
    await sentBox.fill('no-message-matches-this-zq9')
    await expect(rows).toHaveCount(0)
    await page.locator('.folder-tree li[data-path="INBOX.Sent"] a').click()
    await expect(sentBox).toHaveValue('')
    await expect(rows).toHaveCount(all)
  })

  test('the magnifying glass button opens the advanced search for the open folder', async ({ page }) => {
    await page.goto('./?folder=INBOX')
    const button = page.getByRole('toolbar').getByRole('button', { name: 'Advanced search' })
    await expect(button).toHaveAttribute('title', 'Advanced search')
    await expect(button.locator('.bm-icon[data-icon="search"]')).toHaveCount(1)
    await button.click()
    await expect(page).toHaveURL(/\/search\?folder=INBOX$/)
    await expect(page.getByText('Search your mail')).toBeVisible()
  })

  test('the form finds messages in the message list, and opens one', async ({ page }) => {
    await page.goto('./search')
    await expect(page.getByText('Search your mail')).toBeVisible()
    await page.getByLabel('Search for').fill(WORD)
    await page.getByLabel('Search in', { exact: true }).selectOption({ label: 'All fields' })
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/search\\?folder=INBOX&q=${WORD}&where=all$`))

    // The results are the mail list: its toolbar, rows, Select all and pager.
    const list = page.locator('.search-page__list')
    await expect(list.locator('.list-toolbar')).toBeVisible()
    await expect(list.locator('.list-pager .range')).toHaveText(/^1–\d+ of \d+$/)
    // One folder: no folder headings.
    await expect(list.locator('.group-row')).toHaveCount(0)
    // Dates read like the mail list: "Nov 16, 2026".
    await expect(list.locator('.row .col-date').first()).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/)

    // The subject opens the message view; Back shows the results again.
    await list.locator('a.subject').first().click()
    await expect(page).toHaveURL(/\/message\?folder=INBOX&uid=\d+$/)
    await page.goBack()
    await expect(page.locator('.search-page__list .row').first()).toBeVisible()
  })

  test('shows the + marker for a message with an attachment', async ({ page }) => {
    await page.goto('./search?folder=INBOX&q=Photo&where=subject')
    const row = page.locator('.search-page__list .row').filter({ hasText: 'Photo' })
    await expect(row.locator('.marker', { hasText: '+' })).toHaveAttribute('title', 'Has an attachment')
    await expect(row.locator('.marker', { hasText: 'A' })).toHaveCount(0)
  })

  test('All folders groups the results under folder headings and opens a hit in its own folder', async ({ page }) => {
    // "Thanks" is in Sent; WORD matches INBOX mail too.
    const r = await (await page.request.get(`api/search/all?q=${encodeURIComponent(WORD)}&where=all&size=50`)).json()
    const sent = r.messages.find(m => m.folder !== 'INBOX')
    expect(sent, 'a hit outside INBOX').toBeTruthy()
    expect(r.messages.some(m => m.folder === 'INBOX')).toBe(true)

    await page.goto('./search')
    const form = page.locator('.search-form')
    await form.getByLabel('Search for').fill(WORD)
    const folder = form.locator('select[name="folder"]')
    await expect(folder.locator('option').first()).toHaveText('All folders')
    await folder.selectOption({ label: 'All folders' })
    await form.getByRole('button', { name: 'Search' }).click()
    await expect(page).toHaveURL(/[?&]all=1/)
    await expect(page).not.toHaveURL(/[?&]folder=/)

    const list = page.locator('.search-page__list')
    const rows = list.locator('.row:not(.group-row)')
    await expect(rows).toHaveCount(r.messages.length)
    const headings = await list.locator('.group-row .group-name').allInnerTexts()
    expect(headings[0]).toBe('INBOX')
    expect(headings).toContain('Sent')
    expect(new Set(headings).size).toBe(headings.length)

    await list.locator('a.subject').getByText(sent.subject, { exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/message\\?folder=${sent.folder.replace('.', '\\.')}&uid=${sent.uid}$`))
    await expect(page.locator('.reader-header .subject')).toHaveText(sent.subject)

    // Back: the form still says All folders.
    await page.goBack()
    await expect(page).toHaveURL(/[?&]all=1/)
    await expect(folder.locator('option:checked')).toHaveText('All folders')
  })

  test('acts on checked results from different folders, and the quick box narrows them', async ({ page }) => {
    const r = await (await page.request.get(`api/search/all?q=${encodeURIComponent(WORD)}&where=all&size=50`)).json()
    const sent = r.messages.find(m => m.folder !== 'INBOX')
    const inbox = r.messages.find(m => m.folder === 'INBOX' && m.subject !== sent.subject)
    await page.goto(`./search?all=1&q=${encodeURIComponent(WORD)}&where=all`)
    const list = page.locator('.search-page__list')
    const row = m => list.locator(`.row[data-folder="${m.folder}"][data-uid="${m.uid}"]`)
    await expect(row(sent)).toBeVisible()

    // A heading cannot be checked: a click on it changes nothing.
    await list.locator('.group-row').first().click()
    await expect(list.locator('.list-toolbar').getByRole('button', { name: 'Unread', exact: true })).toBeDisabled()

    // Check one row in INBOX and one in Sent, then mark them unread and read again.
    for (const m of [sent, inbox]) {
      await row(m).locator('.col-check input').click()
      await expect(row(m).locator('.col-check input')).toBeChecked()
    }
    const flags = async m => (await (await page.request.get(`api/search/all?q=${encodeURIComponent(WORD)}&where=all&size=50&fresh=1`)).json())
      .messages.find(x => x.folder === m.folder && x.uid === m.uid).flags.seen
    await list.locator('.list-toolbar').getByRole('button', { name: 'Unread', exact: true }).click()
    await expect.poll(() => flags(sent)).toBe(false)
    expect(await flags(inbox)).toBe(false)
    await expect(row(sent)).toHaveClass(/unseen/)
    await list.locator('.list-toolbar').getByRole('button', { name: 'Read', exact: true }).click()
    await expect.poll(() => flags(sent)).toBe(true)
    expect(await flags(inbox)).toBe(true)

    // The quick box narrows the results by Subject, From or To.
    await list.getByLabel('Search these results').fill(sent.subject)
    await expect(list.locator('.row:not(.group-row)')).toHaveCount(r.messages.filter(m => m.subject.includes(sent.subject)).length)
    await expect(row(sent)).toBeVisible()
    await list.getByLabel('Search these results').fill('')
    await expect(list.locator('.row:not(.group-row)')).toHaveCount(r.messages.length)
  })

  test('the page size goes up to 1000 and is remembered', async ({ page }) => {
    const prefs = async () => (await (await page.request.get('api/prefs')).json()).display.pageSize
    const before = await prefs()
    await page.goto(`./search?folder=INBOX&q=${WORD}&where=all`)
    const size = page.locator('.search-page__list .list-pager select')
    await expect(size.locator('option')).toHaveText(['50', '100', '200', '500', '1000'])
    await size.selectOption({ label: '1000' })
    await expect.poll(prefs).toBe(1000)
    // A folder uses it too.
    await page.goto('./?folder=INBOX')
    await expect(page.locator('.list-pager select option:checked')).toHaveText('1000')
    await page.locator('.list-pager select').selectOption({ label: String(before) })
    await expect.poll(prefs).toBe(before)
  })

  test('shows when nothing matches', async ({ page }) => {
    await page.goto('./search?folder=INBOX&q=no-message-matches-this-zq9&where=subject')
    await expect(page.getByText('Nothing in INBOX matches “no-message-matches-this-zq9”.')).toBeVisible()
  })
})
