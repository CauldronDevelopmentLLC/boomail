// Options on the fake backend: the Compose section (addresses with their own
// name and signature, one a wildcard, edited in a dialog; compose settings), display
// (Messages) with the message list columns. Each change is saved, survives a reload, and is
// undone at the end so the test can run again.
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { applyTheme } from './helpers.js'

const USER = process.env.BOOMAIL_E2E_USER || 'test@example.com'
const PASSWORD = process.env.BOOMAIL_E2E_PASSWORD || 'test'
const STAMP = Date.now()
const WILDCARD = `*@e2e-${STAMP}.example.com`
const FIXED = `me@e2e-${STAMP}.example.com`

async function signIn(page) {
  await page.goto('./login')
  await page.getByLabel(/email|address|user/i).first().fill(USER)
  await page.getByLabel(/password/i).first().fill(PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).not.toHaveURL(/\/login/)
  await applyTheme(page)
}

async function save(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Options saved.')).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
})

test('the nav item and /options open the first panel', async ({ page }) => {
  await page.getByRole('link', { name: 'Options' }).or(page.getByRole('button', { name: 'Options' })).first().click()
  await expect(page).toHaveURL(/\/options\/general$/)
  await page.goto('./options')
  await expect(page).toHaveURL(/\/options\/general$/)
  await expect(page.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
})

// The side list order. Sections of other layers appear only when built, so
// the test checks the order of the ones present and requires this layer's.
const ORDER = ['General', 'Theme', 'Compose', 'Messages', 'Folders', 'Filters', 'Password']
const OWN = ['General', 'Compose', 'Messages']

test('sections come in order, old ids redirect, and an unknown section shows the first', async ({ page }) => {
  await page.goto('./options/compose')
  const tabs = page.getByRole('tab')
  await expect(tabs.first()).toBeVisible()
  const names = (await tabs.allInnerTexts()).map(t => t.trim())
  for (const n of OWN) expect(names).toContain(n)
  expect(names[0]).toBe('General')
  if (names.includes('Theme')) expect(names[1]).toBe('Theme')
  expect(names).not.toContain('Own addresses')
  expect(names).not.toContain('Folder display')
  expect(names).not.toContain('Message list')
  expect(names).not.toContain('Display')
  const known = names.filter(n => ORDER.includes(n))
  expect(known).toEqual(ORDER.filter(n => known.includes(n)))

  await page.goto('./options/no-such-section')
  await expect(page).toHaveURL(/\/options\/general$/)
  await expect(page.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')

  await page.goto('./options')
  await expect(page).toHaveURL(/\/options\/general$/)

  await page.goto('./options/identities')
  await expect(page).toHaveURL(/\/options\/compose$/)
  await expect(page.locator('li.address, .bm-empty-state').first()).toBeVisible()

  // folder-display goes to the folders layer's section, or the first one when it is not built.
  await page.goto('./options/columns')
  await expect(page).toHaveURL(/\/options\/display$/)
  await expect(page.locator('.column-list li')).toHaveCount(7)

  await page.goto('./options/folder-display')
  await expect(page).toHaveURL(names.includes('Folders') ? /\/options\/folders$/ : /\/options\/general$/)
})

// The host shows the section title; no panel repeats it as its own heading
// (Password said "Password" twice).
test('no section repeats its title as a heading', async ({ page }) => {
  await page.goto('./options/compose')
  const tabs = page.getByRole('tab')
  await expect(tabs.first()).toBeVisible()
  const n = await tabs.count()
  for (let i = 0; i < n; i++) {
    const title = (await tabs.nth(i).innerText()).trim()
    await tabs.nth(i).click()
    await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.options-head .section-title')).toHaveText(title)
    // Panels load their data; wait for the first field, button or list.
    await expect(page.locator('.options-body').locator('label, button, table, li').first()).toBeVisible()
    const heads = (await page.locator('.options-body').locator('h1, h2, h3, h4, legend').allInnerTexts()).map(t => t.trim())
    expect(heads, title).not.toContain(title)
  }
})

test('only the section body scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 420 })
  await page.goto('./options/compose')
  const panel = page.getByRole('tabpanel')
  await expect(panel).toBeVisible()
  const sizes = await page.evaluate(() => {
    const m = document.querySelector('main')
    const host = document.querySelector('.options-page')
    const list = document.querySelector('[role=tablist]').getBoundingClientRect()
    const p = document.querySelector('.options-body')
    const box = p.getBoundingClientRect()
    const right = host.getBoundingClientRect().right - parseFloat(getComputedStyle(host).paddingRight)
    return {
      main: m.scrollHeight - m.clientHeight,
      panel: p.scrollHeight - p.clientHeight,
      gapLeft: box.left - list.right,
      gapRight: right - box.right
    }
  })
  expect(sizes.main).toBeLessThanOrEqual(1)
  expect(sizes.panel).toBeGreaterThan(0)
  // The body fills the area beside the side list, whatever the window and folder pane.
  expect(sizes.gapLeft).toBeGreaterThanOrEqual(0)
  expect(sizes.gapLeft).toBeLessThanOrEqual(24)
  expect(Math.abs(sizes.gapRight)).toBeLessThanOrEqual(4)
})

test('Save and Cancel sit at the top right and stay visible while the section scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 420 })
  await page.goto('./options/compose')
  const bar = page.locator('#bm-options-actions')
  const saveBtn = bar.getByRole('button', { name: 'Save', exact: true })
  await expect(saveBtn).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Cancel' })).toBeVisible()
  const title = page.locator('.options-head .section-title')
  await expect(title).toHaveText('Compose')
  const name = page.locator('li.address').first()
  await expect(name).toBeVisible()
  const [s, t, n] = await Promise.all([saveBtn.boundingBox(), title.boundingBox(), name.boundingBox()])
  expect(s.x).toBeGreaterThan(t.x + t.width)
  expect(s.y + s.height).toBeLessThanOrEqual(n.y)

  // No field overlaps the button.
  const overlaps = await page.evaluate(() => {
    const b = document.querySelector('#bm-options-actions button').getBoundingClientRect()
    return [...document.querySelectorAll('.options-body input, .options-body textarea, .options-body select')]
      .map(e => e.getBoundingClientRect())
      .filter(r => r.width && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top).length
  })
  expect(overlaps).toBe(0)

  // Unsaved changes show beside the buttons.
  await page.getByLabel('Include me in Reply all').click()
  await expect(bar.getByText('Unsaved changes')).toBeVisible()

  // Scroll the section to the end: the buttons stay where they were.
  await page.locator('.options-body').evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(saveBtn).toBeInViewport()
  expect((await saveBtn.boundingBox()).y).toBeCloseTo(s.y, 0)
  await bar.getByRole('button', { name: 'Cancel' }).click()
  await expect(bar.getByText('Unsaved changes')).toHaveCount(0)
})

test('on a phone the section menu is a column of icons, with a toggle for the names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./options/display')
  const list = page.getByRole('tablist')
  const tab = page.getByRole('tab', { name: 'Messages' })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab).toHaveAttribute('title', 'Messages')
  // Icons only: a narrow menu, and the section starts near the left and top.
  expect((await list.boundingBox()).width).toBeLessThanOrEqual(48)
  await expect.poll(() => labelWidth(tab)).toBeLessThanOrEqual(1)
  const head = await page.locator('.options-head').boundingBox()
  expect(head.x).toBeLessThanOrEqual(56)
  expect(head.y).toBeLessThanOrEqual(110)
  const field = page.locator('.options-body .bm-field').first()
  await expect(field).toBeInViewport()
  expect((await field.boundingBox()).width).toBeGreaterThan(300)

  // Save and Cancel are visible, inside the window and over no field.
  const bar = page.locator('#bm-options-actions')
  for (const name of ['Save', 'Cancel']) {
    const b = bar.getByRole('button', { name, exact: true })
    await expect(b).toBeInViewport({ ratio: 1 })
    // Only the section menu is icons only: panel buttons keep their labels.
    expect((await b.locator('.bm-button__label').boundingBox())?.width ?? 0).toBeGreaterThan(20)
  }
  const overlaps = await page.evaluate(() => {
    const out = []
    for (const btn of document.querySelectorAll('#bm-options-actions button')) {
      const b = btn.getBoundingClientRect()
      for (const e of document.querySelectorAll('.options-body input, .options-body select, .options-top, .bm-tabs__list')) {
        const r = e.getBoundingClientRect()
        if (r.width && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) out.push(e.className)
      }
    }
    return out
  })
  expect(overlaps).toEqual([])
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(wide).toBeLessThanOrEqual(0)

  // The toggle shows the names, for the browser session.
  const names = page.getByRole('button', { name: 'Show section names' })
  await expect(names).toHaveAttribute('aria-pressed', 'false')
  await names.click()
  const hide = page.getByRole('button', { name: 'Hide section names' })
  await expect(hide).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => labelWidth(tab)).toBeGreaterThan(20)
  expect((await list.boundingBox()).width).toBeGreaterThan(80)
  await page.goto('./options/compose')
  await expect.poll(() => labelWidth(page.getByRole('tab', { name: 'Compose' }))).toBeGreaterThan(20)
  await page.getByRole('button', { name: 'Hide section names' }).click()
  await expect.poll(() => labelWidth(page.getByRole('tab', { name: 'Compose' }))).toBeLessThanOrEqual(1)

  // A desktop always shows the names and has no toggle.
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(() => labelWidth(page.getByRole('tab', { name: 'Compose' }))).toBeGreaterThan(20)
  await expect(page.getByRole('button', { name: /section names/ })).toBeHidden()
})

// The width of a tab's label: 1px or less when the kit hides it for screen
// readers only (bm-compact-on-phone), so toBeHidden does not apply.
async function labelWidth(tab) {
  return (await tab.locator('.bm-tabs__label').boundingBox())?.width ?? 0
}

// True when the boxes of every locator overlap vertically: one visual row.
async function onOneRow(locators) {
  const boxes = await Promise.all(locators.map(l => l.boundingBox()))
  const top = Math.max(...boxes.map(b => b.y))
  const bottom = Math.min(...boxes.map(b => b.y + b.height))
  return top < bottom
}

test('compose: one line per address, an edit dialog with name and signature, the default highlighted', async ({ page }, testInfo) => {
  // BOOMAIL_E2E_SHOTS=dir keeps the screenshots somewhere else than the test's output folder.
  const shot = name => path.join(process.env.BOOMAIL_E2E_SHOTS || testInfo.outputPath(), `options-compose-${name}-${process.env.BOOMAIL_E2E_THEME || 'light'}.png`)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('./options/compose')
  await expect(page.getByLabel('Reply quote line')).toBeVisible()
  const rows = page.locator('li.address')
  await expect(rows.first()).toBeVisible()
  const before = await rows.count()
  const oldDefault = await page.locator('li.address.default .email').textContent()
  // No shared name or signature on the section.
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Signature', { exact: true })).toHaveCount(0)

  const dialog = page.getByRole('dialog')
  // New address: checked in the dialog.
  await page.getByRole('button', { name: 'New address' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'New address' })).toBeVisible()
  await dialog.getByLabel('Address', { exact: true }).fill('not an address')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog.getByText(/email address/)).toBeVisible()
  await dialog.getByLabel('Address', { exact: true }).fill(WILDCARD)
  await dialog.getByLabel('Name', { exact: true }).fill('E2E Wild')
  await dialog.getByLabel('Signature', { exact: true }).fill('Wild\nsignature')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()

  await page.getByRole('button', { name: 'New address' }).click()
  await dialog.getByLabel('Address', { exact: true }).fill(FIXED)
  await dialog.getByLabel('Name', { exact: true }).fill('E2E Fixed')
  await dialog.getByLabel('Reply-To', { exact: true }).fill(USER)
  await dialog.getByLabel('Signature', { exact: true }).fill('Fixed signature')
  await dialog.getByLabel('Use as default').check()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(rows).toHaveCount(before + 2)
  await save(page)

  await page.reload()
  await expect(rows).toHaveCount(before + 2)
  const a = rows.nth(before), b = rows.nth(before + 1)
  // One line each: the address, the arrows and the trash; nothing else.
  await expect(a.locator('.email')).toHaveText(WILDCARD)
  await expect(a).not.toContainText('E2E Wild')
  await expect(a.locator('input, textarea')).toHaveCount(0)
  for (const row of [a, b]) {
    const open = row.getByRole('button', { name: /^Edit / })
    expect(await onOneRow([
      open, row.getByRole('button', { name: 'Move up' }), row.getByRole('button', { name: 'Move down' }),
      row.getByRole('button', { name: /^Remove / })
    ])).toBe(true)
    expect((await row.boundingBox()).height).toBeLessThan(48)
  }
  await expect(a.locator('.email')).toHaveCSS('text-overflow', 'ellipsis')
  await expect(a.locator('.email')).toHaveCSS('white-space', 'nowrap')
  // The default: highlighted with a badge, and only that one.
  await expect(b).toHaveClass(/default/)
  await expect(b.getByText('Default', { exact: true })).toBeVisible()
  await expect(page.locator('li.address.default')).toHaveCount(1)
  expect(await b.evaluate(el => getComputedStyle(el).borderLeftColor)).not.toBe(await a.evaluate(el => getComputedStyle(el).borderLeftColor))
  await expect(b.getByRole('button', { name: 'Move down' })).toBeDisabled()
  await expect(rows.first().getByRole('button', { name: 'Move up' })).toBeDisabled()
  await page.screenshot({ path: shot('desktop') })

  // The row opens the edit dialog with that address's own name and signature.
  await a.getByRole('button', { name: `Edit ${WILDCARD}` }).click()
  await expect(dialog.getByRole('heading', { name: 'Edit address' })).toBeVisible()
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('E2E Wild')
  await expect(dialog.getByLabel('Signature', { exact: true })).toHaveValue('Wild\nsignature')
  await page.screenshot({ path: shot('dialog-desktop') })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  // From the keyboard too.
  await b.getByRole('button', { name: `Edit ${FIXED}` }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('E2E Fixed')
  await expect(dialog.getByLabel('Reply-To', { exact: true })).toHaveValue(USER)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Phone width: still one line per address, nothing wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => onOneRow([a.locator('.email'), a.getByRole('button', { name: /^Remove / })])).toBe(true)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(wide).toBeLessThanOrEqual(0)
  await page.screenshot({ path: shot('phone') })
  await a.getByRole('button', { name: `Edit ${WILDCARD}` }).click()
  await expect(dialog).toBeInViewport()
  await page.screenshot({ path: shot('dialog-phone') })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await page.setViewportSize({ width: 1280, height: 800 })

  // Move: the arrows reorder.
  await b.getByRole('button', { name: 'Move up' }).click()
  await expect(rows.nth(before).locator('.email')).toHaveText(FIXED)

  // Undo, so the test can run again: the trash asks first.
  for (const email of [FIXED, WILDCARD]) {
    await page.locator('li.address', { hasText: email }).getByRole('button', { name: `Remove ${email}` }).click()
    await expect(dialog.getByRole('heading', { name: 'Remove this address?' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
  }
  await expect(rows).toHaveCount(before)
  const def = page.locator('li.address.default .email')
  if ((await def.textContent()) !== oldDefault) {
    await page.locator('li.address', { hasText: oldDefault }).getByRole('button', { name: /^Edit / }).click()
    await dialog.getByLabel('Use as default').check()
    await dialog.getByRole('button', { name: 'Done' }).click()
  }
  await save(page)
  await page.reload()
  await expect(rows).toHaveCount(before)
  await expect(def).toHaveText(oldDefault)
})

test('general: language, time zone, date and hour format, and notifications', async ({ page }) => {
  await page.goto('./options/general')
  const body = page.locator('.options-body')
  for (const label of ['Language', 'Time zone', 'Date format', 'Hour format']) await expect(body.getByLabel(label, { exact: true })).toBeVisible()
  await expect(body.getByRole('heading', { name: 'Notifications' })).toBeVisible()
  await expect(body.getByLabel('Messages per page')).toHaveCount(0)

  // BmSelect option values are indexes; pick by label.
  const hour = () => page.locator('.options-body').getByLabel('Hour format', { exact: true })
  const H12 = '12 hour (3:45 PM)', H24 = '24 hour (15:45)'
  const was = await hour().locator('option:checked').innerText()
  const other = was === H24 ? H12 : H24
  await hour().selectOption({ label: other })
  await save(page)
  await page.reload()
  await expect(hour().locator('option:checked')).toHaveText(other)
  await hour().selectOption({ label: was })
  await save(page)

  // Messages keeps only the page size and the list columns.
  await page.getByRole('tab', { name: 'Messages', exact: true }).click()
  await expect(page.locator('.options-body').getByLabel('Messages per page')).toBeVisible()
  for (const label of ['Language', 'Time zone']) await expect(page.locator('.options-body').getByLabel(label, { exact: true })).toHaveCount(0)
  await expect(page.locator('.options-body').getByRole('heading', { name: 'Notifications' })).toHaveCount(0)
})

test('display: page size', async ({ page }) => {
  await page.goto('./options/compose')
  await page.getByRole('tab', { name: 'Messages', exact: true }).click()
  await expect(page).toHaveURL(/\/options\/display$/)

  const size = page.getByLabel('Messages per page')
  const oldSize = await size.inputValue()
  await size.fill('5000')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Enter a whole number from 10 to 1000.')).toBeVisible()

  await size.fill('123')
  await save(page)
  await page.reload()
  await expect(page.getByLabel('Messages per page')).toHaveValue('123')

  await page.getByLabel('Messages per page').fill(oldSize)
  await save(page)
})

test('messages: list column order', async ({ page }) => {
  await page.goto('./options/display')
  await expect(page.getByText('Show as threads')).toHaveCount(0)
  const rows = page.locator('.column-list li')
  const order = () => rows.evaluateAll(els => els.map(e => e.dataset.column)).catch(() => [])
  await expect.poll(order).toHaveLength(7)
  const before = await order()

  await rows.nth(1).getByRole('button', { name: 'Move up' }).click()
  const moved = [before[1], before[0], ...before.slice(2)]
  await expect.poll(order).toEqual(moved)
  await save(page)
  await page.reload()
  await expect.poll(order).toEqual(moved)

  await rows.nth(1).getByRole('button', { name: 'Move up' }).click()
  await expect.poll(order).toEqual(before)
  await save(page)
})
