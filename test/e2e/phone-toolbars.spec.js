// Phone toolbars (390 px): toolbars with many buttons show icons only;
// a toolbar with one or two buttons that fit keeps the text (the user's
// rule). The list and compose toolbars are icons only, the reader toolbar
// takes at most two rows, the options section menu is a rail of centred
// icons, and New address, Change password, Add rule, New folder, Attach
// files, Priority and the HTML / Plain text tabs keep their text. Every
// button keeps a tooltip. Runs in any theme (BOOMAIL_E2E_THEME).

import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const JO = { user: 'jo@example.com', password: 'boo' }
const ANN = { user: 'ann@example.com', password: 'ann' }
const HTML_SUBJECT = 'This week: tiny servers and big batteries'

test.use({ viewport: { width: 390, height: 844 } })

// Every visible kit button under root: is its label shown, is it square,
// has it a tooltip.
async function buttons(page, root) {
  await expect(page.locator(root).first()).toBeVisible()
  return page.locator(root).evaluateAll(roots => roots.flatMap(r =>
    [...r.querySelectorAll('.bm-button')].filter(el => el.getBoundingClientRect().width > 0).map(el => {
      const b = el.getBoundingClientRect()
      const label = el.querySelector('.bm-button__label')
      return {
        name: (label?.textContent || el.getAttribute('aria-label') || '').trim(),
        icon: el.querySelector('.bm-icon')?.getAttribute('data-icon') || '',
        labelShown: label ? label.getBoundingClientRect().width > 1 : false,
        square: Math.abs(b.width - b.height) < 0.5,
        title: el.getAttribute('title') || '',
        top: Math.round(b.top)
      }
    })))
}

// A button found by its accessible name shows its text.
async function showsText(page, name) {
  const b = page.getByRole('button', { name, exact: true }).first()
  await expect(b).toBeVisible()
  const w = await b.locator('.bm-button__label').evaluate(el => el.getBoundingClientRect().width)
  expect(w, `${name} shows its text`).toBeGreaterThan(20)
  await expect(b).toHaveAttribute('title', /.+/)
}

function iconsOnly(list, where) {
  expect(list.length, `${where}: buttons`).toBeGreaterThan(1)
  expect(list.filter(b => b.labelShown || !b.square).map(b => b.name), `${where}: icon only`).toEqual([])
  expect(list.filter(b => !b.title).map(b => b.name), `${where}: tooltips`).toEqual([])
}

// The phone menu's items: icon and text.
async function menuItems(page, root) {
  await page.locator(`${root} .more button`).click()
  const menu = page.locator(`${root} .bm-menu`)
  await expect(menu).toBeVisible()
  const box = await menu.boundingBox()
  expect(box.x, 'menu inside the window').toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, 'menu inside the window').toBeLessThanOrEqual(390)
  return menu.locator('.bm-menu__item').evaluateAll(els => els.map(e => ({
    icon: e.querySelector('.bm-icon')?.getAttribute('data-icon') || '',
    label: e.querySelector('.bm-menu__label').textContent.trim(),
    disabled: e.getAttribute('aria-disabled') === 'true'
  })))
}

test('the message list toolbar: folder name, search and menu; then Move left and Delete right', async ({ page }) => {
  await login(page, JO)
  await page.goto('./?folder=INBOX')
  await expect(page.locator('.message-list .row').first()).toBeVisible()
  const list = await buttons(page, '.list-toolbar')
  iconsOnly(list, 'list toolbar')
  // Row one: the folder name (a label), the search box and its button, the
  // menu. Row two: the Move dropdown and button, then Delete at the right.
  expect(list.map(b => b.icon)).toEqual(['search', 'move', 'delete', 'more'])
  const top = icon => list.find(b => b.icon === icon).top
  expect(top('more')).toBe(top('search'))
  expect(top('move')).toBeGreaterThan(top('search'))
  expect(top('delete')).toBe(top('move'))
  const heading = page.locator('.list-toolbar .heading')
  await expect(heading).toHaveText('INBOX')
  await expect(page.locator('.list-toolbar .heading select')).toHaveCount(0)
  const name = await heading.boundingBox()
  const search = await page.locator('.list-toolbar .search-box input').boundingBox()
  expect(Math.abs(name.y + name.height / 2 - (top('search') + 16))).toBeLessThan(2)
  expect(name.x + name.width).toBeLessThanOrEqual(search.x)
  const bar = await page.locator('.list-toolbar').boundingBox()
  const select = await page.locator('.list-toolbar .move-target select').boundingBox()
  const del = await page.locator('.list-toolbar .delete').boundingBox()
  expect(select.x - bar.x, 'Move on the left').toBeLessThan(16)
  expect(select.x).toBeLessThan((await page.locator('.list-toolbar .move-go').boundingBox()).x)
  expect(bar.x + bar.width - (del.x + del.width), 'Delete on the right').toBeLessThan(16)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  // The menu: Read, Unread and Download, off until a message is checked.
  expect(await menuItems(page, '.list-toolbar')).toEqual([
    { icon: 'markRead', label: 'Read', disabled: true },
    { icon: 'markUnread', label: 'Unread', disabled: true },
    { icon: 'download', label: 'Download', disabled: true }
  ])
  await page.keyboard.press('Escape')
  await page.locator('.message-list .row').first().locator('.bm-checkbox, input[type="checkbox"]').first().click()
  expect((await menuItems(page, '.list-toolbar')).every(i => !i.disabled)).toBe(true)
})

test('the reader toolbar: Back and the More menu; HTML and Plain text keep their text', async ({ page }) => {
  await login(page, JO)
  const res = await page.request.get('api/messages?folder=INBOX&size=500&sort=arrival&dir=asc')
  const m = (await res.json()).messages.find(x => x.subject === HTML_SUBJECT)
  await page.goto(`./message?folder=INBOX&uid=${m.uid}`)
  await expect(page.locator('.reader-pane .subject')).toHaveText(HTML_SUBJECT)
  const list = await buttons(page, '.reader-toolbar')
  iconsOnly(list, 'reader toolbar')
  expect(list.map(b => b.icon)).toEqual(['backToList', 'more'])
  expect(new Set(list.map(b => b.top)).size, 'one row').toBe(1)
  const bar = await page.locator('.reader-toolbar').boundingBox()
  const more = await page.locator('.reader-toolbar .more').boundingBox()
  expect(bar.x + bar.width - (more.x + more.width), 'menu on the right').toBeLessThan(16)
  const items = await menuItems(page, '.reader-toolbar')
  expect(items.map(i => i.icon)).toEqual(['reply', 'replyAll', 'forward', 'forwardAttachment', 'history', 'move', 'markRead', 'delete', 'showImages', 'viewSource', 'print'])
  expect(items.every(i => i.label)).toBe(true)
  // Move to opens a dialog.
  await page.locator('.reader-toolbar .bm-menu__item', { hasText: 'Move to…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Move to folder' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  // HTML and Plain text are tabs with text, no icons.
  for (const name of ['HTML', 'Plain text']) {
    const tab = page.getByRole('tab', { name })
    await expect(tab).toBeVisible()
    expect(await tab.locator('.bm-tabs__label').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(20)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('compose: icon buttons, trash for Discard, text on Attach files and Priority', async ({ page }) => {
  await login(page, JO)
  await page.goto('./compose')
  await expect(page.locator('.send-bar .send')).toBeVisible()
  const list = await buttons(page, '.send-bar .buttons')
  iconsOnly(list, 'send bar')
  const icon = name => list.find(b => b.name === name)?.icon
  expect(icon('Send')).toBe('send')
  expect(icon('Save draft')).toBe('saveDraft')
  expect(icon('Discard')).toBe('delete')
  expect(icon('Add signature')).toBe('addSignature')
  // The trash and signature pictures, not just the names.
  await expect(page.locator('.send-bar .discard svg')).toHaveClass(/lucide-trash-2/)
  await expect(page.locator('.send-bar .add-signature svg')).toHaveClass(/lucide-signature/)
  await showsText(page, 'Attach files')
  const priority = page.locator('.editor-options .bm-menu-button').first()
  await expect(priority).toContainText('Priority')
  expect(await priority.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(80)
  // Priority sits on the Send row; the read receipt may wrap below it.
  const pTop = await priority.evaluate(el => el.getBoundingClientRect().top)
  expect(Math.abs(pTop - list[0].top)).toBeLessThan(2)
  await expect(page.locator('.send-bar').getByLabel('Request read receipt')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('options: the section menu is a rail of centred icons', async ({ page }) => {
  await login(page, JO)
  await page.goto('./options/display')
  await expect(page.getByRole('tabpanel')).toBeVisible()
  const tabs = await page.locator('.options-tabs [role="tab"]').evaluateAll(els => els.map(el => {
    const b = el.getBoundingClientRect()
    const i = el.querySelector('.bm-icon').getBoundingClientRect()
    const cs = getComputedStyle(el)
    return {
      name: el.getAttribute('title'),
      selected: el.getAttribute('aria-selected') === 'true',
      offset: Math.abs((i.left + i.width / 2) - (b.left + b.width / 2)),
      width: b.width,
      label: el.querySelector('.bm-tabs__label').getBoundingClientRect().width,
      border: [cs.borderTopWidth, cs.borderLeftWidth, cs.borderBottomWidth].join(' '),
      radius: cs.borderTopLeftRadius,
      background: cs.backgroundColor
    }
  }))
  expect(tabs.length).toBeGreaterThan(3)
  expect(tabs.filter(t => t.offset > 1).map(t => t.name), 'icons centred').toEqual([])
  expect([...new Set(tabs.map(t => t.width))], 'one width').toHaveLength(1)
  expect(tabs[0].width).toBeLessThanOrEqual(40)
  expect(tabs.filter(t => t.label > 1).map(t => t.name), 'names hidden').toEqual([])
  expect(tabs.filter(t => !t.name).length, 'tooltips').toBe(0)
  // No button box: no border but the selected bar on the right, no rounding,
  // and only the selected tab has a background.
  expect([...new Set(tabs.map(t => t.border))]).toEqual(['0px 0px 0px'])
  expect([...new Set(tabs.map(t => t.radius))]).toEqual(['0px'])
  expect([...new Set(tabs.filter(t => !t.selected).map(t => t.background))]).toEqual(['rgba(0, 0, 0, 0)'])
  // The names toggle still shows the names.
  await page.getByRole('button', { name: 'Show section names' }).click()
  const shown = await page.locator('.options-tabs .bm-tabs__label').evaluateAll(els => els.map(el => el.getBoundingClientRect().width))
  expect(shown.every(w => w > 20)).toBe(true)
  await page.getByRole('button', { name: 'Hide section names' }).click()
  // Cancel (was Undo changes) keeps its text: Save and Cancel are two buttons.
  await showsText(page, 'Save')
  await showsText(page, 'Cancel')
})

test('New address, Change password, New folder and Add rule keep their text', async ({ page }) => {
  await login(page, JO)
  await page.goto('./options/compose')
  await showsText(page, 'New address')
  await page.goto('./options/password')
  await showsText(page, 'Change password')
  await page.goto('./options/folders')
  await showsText(page, 'New folder')
  await login(page, ANN)
  await page.goto('./options/filters')
  await expect(page.getByRole('tabpanel')).toBeVisible()
  await showsText(page, 'Add rule')
})

test('desktop list toolbar: folder name left, search in the middle, Move to and Read Unread Download Delete right; bare sort headers', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await login(page, JO)
  await page.goto('./?folder=INBOX')
  await expect(page.locator('.message-list .row').first()).toBeVisible()
  const bar = await page.locator('.list-toolbar').boundingBox()
  const box = sel => page.locator(sel).first().boundingBox()
  const name = await box('.list-toolbar .heading')
  const search = await box('.list-toolbar .search-box')
  const actions = await box('.list-toolbar .actions')
  await expect(page.locator('.list-toolbar .heading')).toHaveText('INBOX')
  expect(name.x - bar.x).toBeLessThan(16)
  expect(search.x).toBeGreaterThan(name.x + name.width)
  expect(bar.x + bar.width - (actions.x + actions.width)).toBeLessThan(16)
  expect(search.x + search.width).toBeLessThan(actions.x)
  // The search box sits in the middle of the space between the name and
  // the actions.
  const left = search.x - (name.x + name.width)
  const right = actions.x - (search.x + search.width)
  expect(Math.abs(left - right), `${left} vs ${right}`).toBeLessThan(30)
  const names = await page.locator('.list-toolbar .actions .bm-button').evaluateAll(els => els.map(e => e.textContent.trim()))
  expect(names).toEqual(['Move to', 'Read', 'Unread', 'Download', 'Delete'])
  // Move to comes before its folder dropdown.
  expect((await box('.list-toolbar .move-go')).x).toBeLessThan((await box('.list-toolbar .move-target')).x)
  // When the window is too narrow for one row, the actions stay at the right.
  await page.setViewportSize({ width: 900, height: 800 })
  const bar2 = await page.locator('.list-toolbar').boundingBox()
  const actions2 = await box('.list-toolbar .actions')
  expect(bar2.x + bar2.width - (actions2.x + actions2.width)).toBeLessThan(16)
  await page.setViewportSize({ width: 1280, height: 800 })
  // The Move folder dropdowns use smaller text than the buttons, at the same height.
  const sel = page.locator('.list-toolbar .move-target select')
  expect(await sel.evaluate(e => getComputedStyle(e).fontSize)).toBe('14px')
  expect((await sel.boundingBox()).height).toBe(32)
  // Sort headers: no border or background; an arrow only on the sorted column.
  const heads = await page.locator('.message-list .head .bm-sort-header').evaluateAll(els => els.map(e => {
    const cs = getComputedStyle(e)
    return { border: cs.borderTopWidth, bg: cs.backgroundColor, arrow: !!e.querySelector('.bm-icon'), sorted: e.dataset.sorted || '' }
  }))
  expect(heads.length).toBeGreaterThan(2)
  expect([...new Set(heads.map(h => `${h.border} ${h.bg}`))]).toEqual(['0px rgba(0, 0, 0, 0)'])
  expect(heads.filter(h => h.arrow).length).toBe(1)
  expect(heads.filter(h => h.arrow)[0].sorted).toMatch(/asc|desc/)
})
