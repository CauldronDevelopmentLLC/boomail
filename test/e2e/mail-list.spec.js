// Mail list on the fake backend (track R1): folder tree, message list,
// header sort, paging and list actions.
//
// Login: BOOMAIL_E2E_LIST_USER and BOOMAIL_E2E_LIST_PASSWORD, or the fake
// jo user, who has the Lists, Projects and Biz folders. The fake
// mail store keeps changes for the life of the dev server, so each test
// puts back what it changes.

import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

if (process.env.BOOMAIL_E2E_DEBUG) {
  test.beforeEach(({ page }) => {
    page.on('console', m => console.log('console', m.type(), m.text()))
    page.on('pageerror', e => console.log('pageerror', e.message))
  })
}

const USER = process.env.BOOMAIL_E2E_LIST_USER || 'jo@example.com'
const PASSWORD = process.env.BOOMAIL_E2E_LIST_PASSWORD || 'boo'

const signIn = page => login(page, { user: USER, password: PASSWORD })

const folderRow = (page, path) => page.locator(`li.folder[data-path="${path}"]`)
const rows = page => page.locator('.message-list .row')
const toolbar = page => page.getByRole('toolbar')
// A click on the date cell toggles the row's checkbox; only the subject opens.
const toggle = (row, opts) => row.locator('.col-date').click(opts)
const box = row => row.locator('.col-check input')

async function openFolder(page, path) {
  await folderRow(page, path).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`folder=${encodeURIComponent(path).replace(/\./g, '\\.')}`))
  await expect(folderRow(page, path)).toHaveClass(/current/)
}

// Move the checked rows: choose a top-level folder, then click Move.
async function moveTo(page, folder) {
  await toolbar(page).getByLabel('Move to folder').selectOption({ label: folder })
  await toolbar(page).getByRole('button', { name: 'Move to', exact: true }).click()
}

test.describe('mail list', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page)
    await page.goto('./')
    await expect(rows(page).first()).toBeVisible()
  })

  test('shows special folders first, counts, and no Purge on Trash', async ({ page }) => {
    const special = ['INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash']
    for (const [i, path] of special.entries()) {
      await expect(page.locator('li.folder').nth(i)).toHaveAttribute('data-path', path)
    }
    await expect(folderRow(page, 'Lists.FSB')).toHaveCount(1)
    await expect(folderRow(page, 'INBOX')).toHaveClass(/current/)
    await openFolder(page, 'INBOX.Trash')
    await expect(page.getByText(/purge|empty trash/i)).toHaveCount(0)
  })

  test('collapses a folder group and remembers it', async ({ page }) => {
    await expect(folderRow(page, 'Lists.FSB')).toBeVisible()
    const saved = page.waitForResponse(r => r.url().includes('/api/prefs') && r.request().method() === 'PUT')
    await folderRow(page, 'Lists').getByRole('button', { name: 'Collapse Lists' }).click()
    await expect(folderRow(page, 'Lists.FSB')).toHaveCount(0)
    expect((await saved).ok()).toBe(true)
    await page.reload()
    await expect(folderRow(page, 'Lists')).toBeVisible()
    await expect(folderRow(page, 'Lists.FSB')).toHaveCount(0)
    await folderRow(page, 'Lists').getByRole('button', { name: 'Expand Lists' }).click()
    await expect(folderRow(page, 'Lists.FSB')).toBeVisible()
  })

  test('top-level folders start near the pane edge; nested ones indent; the chevron comes first', async ({ page }) => {
    const pane = await page.locator('#bm-sidebar').boundingBox()
    const nameX = async path => (await folderRow(page, path).locator('.name .bm-icon').first().boundingBox()).x
    for (const path of ['INBOX', 'Biz', 'Lists', 'Projects']) {
      // The 16 px chevron column, then the folder icon.
      expect(await nameX(path) - pane.x, path).toBeLessThanOrEqual(28)
    }
    expect(await nameX('Lists.FSB')).toBeGreaterThan(await nameX('Lists') + 10)
    const lists = folderRow(page, 'Lists')
    const chevron = lists.getByRole('button', { name: 'Collapse Lists' })
    await expect(chevron).toHaveAttribute('aria-expanded', 'true')
    const name = await lists.locator('.name').boundingBox()
    // Left of the name, and drawn bare (no button border).
    expect((await chevron.boundingBox()).x + 16).toBeLessThanOrEqual(name.x + 1)
    expect(await chevron.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('0px')
  })

  test('Check keeps its size while it checks, so the buttons after it stay put', async ({ page }) => {
    const check = page.locator('.top-bar .sidebar-toggle + button')
    await expect(check).toHaveAttribute('title', 'Check all folders for new mail')
    await expect(check).toHaveText('Check')
    const next = page.locator('.top-bar .nav > *').first()
    const before = { check: await check.boundingBox(), next: await next.boundingBox() }
    let release
    const held = new Promise(r => { release = r })
    await page.route('**/api/folders**', async route => { await held; await route.continue() })
    await check.click()
    await expect(check).toHaveAttribute('aria-busy', 'true')
    const during = { check: await check.boundingBox(), next: await next.boundingBox() }
    release()
    await expect(check).not.toHaveAttribute('aria-busy', 'true')
    await page.unroute('**/api/folders**')
    expect(during.check.width).toBe(before.check.width)
    expect(during.next.x).toBe(before.next.x)
  })

  test('alternate rows; no sort menu, direction or Thread button in the toolbar', async ({ page }) => {
    await expect(rows(page).nth(1)).toHaveClass(/alt/)
    await expect(rows(page).nth(0)).not.toHaveClass(/alt/)
    const bar = toolbar(page)
    // No visible menu (the phone's More menu is hidden on a desktop).
    await expect(bar.locator('[aria-haspopup="menu"]:visible')).toHaveCount(0)
    await expect(bar.getByRole('button', { name: /thread/i })).toHaveCount(0)
    await expect(bar.getByRole('button', { name: /sort|first/i })).toHaveCount(0)
  })

  test('every column header lines up with its column text', async ({ page }) => {
    // Text extents (not the cell boxes): a header's text starts where its
    // column's text starts; right-aligned columns (Date, Size) end together.
    const edges = () => page.evaluate(() => {
      const text = el => {
        const r = document.createRange()
        r.selectNodeContents(el)
        const b = r.getBoundingClientRect()
        return b.width ? { left: b.left, right: b.right } : null
      }
      const row = document.querySelector('.message-list .row')
      return [...document.querySelectorAll('.message-list .head .cell')].map(h => {
        const col = [...h.classList].find(c => c.startsWith('col-') && c !== 'col-check')
        if (!col) return null
        const label = h.querySelector('.bm-sort-header__label') || h.querySelector('span') || h
        const cell = row.querySelector('.' + col)
        const body = cell.querySelector('.subject') || cell
        const end = getComputedStyle(cell).textAlign === 'right'
        return { col, end, head: text(label), cell: text(body) }
      }).filter(Boolean)
    })
    const check = async () => {
      const list = await edges()
      expect(list.map(c => c.col)).toEqual(expect.arrayContaining(['col-from', 'col-date', 'col-subject', 'col-size']))
      for (const c of list) {
        if (!c.head || !c.cell) continue
        const side = c.end ? 'right' : 'left'
        expect(Math.abs(c.head[side] - c.cell[side]), `${c.col} ${side}`).toBeLessThanOrEqual(1)
      }
      expect(list.find(c => c.col === 'col-date').end).toBe(true)
    }
    // Sorted by arrival (the Date header has its arrow), then by subject.
    await check()
    await page.locator('.message-list .head .col-subject .bm-sort-header').click()
    await expect(page.locator('.message-list .head .col-subject .bm-sort-header')).toHaveAttribute('data-sorted', /asc|desc/)
    await check()
    await page.locator('.message-list .head .col-date .bm-sort-header').click()
  })

  test('a header click sorts by that column and a second click reverses it', async ({ page }) => {
    const head = page.locator('.message-list .head .col-subject button')
    await expect(head).not.toHaveClass(/sorted/)
    const first = page.waitForRequest(r => r.url().includes('/api/messages?') && r.url().includes('sort=subject'))
    await head.click()
    const dir = new URL((await first).url()).searchParams.get('dir')
    await expect(head).toHaveClass(/sorted/)
    const other = dir === 'asc' ? 'desc' : 'asc'
    const second = page.waitForRequest(r => r.url().includes('sort=subject') && r.url().includes(`dir=${other}`))
    await head.click()
    await second
    // Back to the default sort for the other tests.
    const back = page.waitForRequest(r => r.url().includes('sort=arrival'))
    await page.locator('.message-list .head .col-date button').click()
    await back
  })


  test('selection actions are off until a row is selected', async ({ page }) => {
    const bar = toolbar(page)
    const actions = ['Delete', 'Read', 'Unread']
    for (const name of actions) await expect(bar.getByRole('button', { name, exact: true })).toBeDisabled()
    await expect(bar.getByRole('button', { name: 'Read', exact: true })).toHaveAttribute('title', /Mark the checked messages as read.*Check messages first/)
    await toggle(rows(page).first())
    for (const name of actions) await expect(bar.getByRole('button', { name, exact: true })).toBeEnabled()
    await expect(bar.getByRole('button', { name: 'Read', exact: true })).toHaveAttribute('title', 'Mark the checked messages as read.')
    for (const b of await bar.getByRole('button').all()) expect((await b.getAttribute('title')) || '').not.toBe('')
  })

  test('Move needs checked rows and a folder, and moves the checked rows', async ({ page }) => {
    const move = toolbar(page).getByRole('button', { name: 'Move to', exact: true })
    await expect(move).toBeDisabled()
    await expect(move).toHaveAttribute('title', /Move the checked messages to the folder chosen in the list/)
    await openFolder(page, 'Biz')
    const before = await rows(page).count()
    expect(before).toBeGreaterThanOrEqual(2)
    const subjects = []
    for (const i of [0, 1]) {
      subjects.push((await rows(page).nth(i).locator('a.subject').textContent()).trim())
      await toggle(rows(page).nth(i))
    }
    await expect(move).toBeDisabled()
    const select = toolbar(page).getByLabel('Move to folder')
    await expect(select.locator('option', { hasText: /^\s*Biz$/ })).toHaveCount(0)
    await select.selectOption({ label: 'Projects' })
    await move.click()
    await expect(rows(page)).toHaveCount(before - 2)
    await expect(page.getByText('Moved 2 messages to Projects.')).toBeVisible()

    // Put them back. The dropdown remembers Projects, so choose Biz.
    await openFolder(page, 'Projects')
    for (const s of subjects) await toggle(rows(page).filter({ hasText: s }).first())
    await moveTo(page, 'Biz')
    await openFolder(page, 'Biz')
    await expect(rows(page)).toHaveCount(before)
  })

  test('a clicked header has no outline; keyboard focus draws one inside the cell', async ({ page }) => {
    const head = page.locator('.message-list .head .col-subject button')
    const outline = () => head.evaluate(el => getComputedStyle(el).outlineStyle)
    await head.click()
    await expect(head).toHaveClass(/sorted/)
    expect(await outline()).toBe('none')
    // The sorted header is a plain kit button: no pressed look, the same
    // rest colors as the other headers once the mouse leaves.
    await page.mouse.move(1, 1)
    const rest = el => { const s = getComputedStyle(el); return `${s.backgroundColor} ${s.borderTopColor}` }
    expect(await head.evaluate(rest)).toBe(await page.locator('.message-list .head .col-from button').evaluate(rest))
    expect(await head.getAttribute('aria-pressed')).toBe(null)
    // Keyboard focus: focus the control before the Subject header, then Tab.
    await head.evaluate(el => {
      const all = [...el.closest('.head').querySelectorAll('input, button')]
      all[all.indexOf(el) - 1].focus()
    })
    await page.keyboard.press('Tab')
    await expect(head).toBeFocused()
    expect(await outline()).toBe('solid')
    const fits = await head.evaluate(el => {
      const s = getComputedStyle(el)
      const width = parseFloat(s.outlineWidth)
      const offset = parseFloat(s.outlineOffset)
      const b = el.getBoundingClientRect()
      const c = el.closest('.cell').getBoundingClientRect()
      const out = width + offset // how far the ring reaches past the button
      return b.left - out >= c.left - 0.5 && b.right + out <= c.right + 0.5 &&
        b.top - out >= c.top - 0.5 && b.bottom + out <= c.bottom + 0.5
    })
    expect(fits).toBe(true)
    // Back to the default sort for the other tests.
    const back = page.waitForRequest(r => r.url().includes('sort=arrival'))
    await page.locator('.message-list .head .col-date button').click()
    await back
  })

  test('the Date header sorts by arrival time', async ({ page }) => {
    const head = page.locator('.message-list .head .col-date button')
    await expect(head).toHaveText('Date')
    // Make sure the list is not sorted by arrival yet, then click the header.
    if (/\bsorted\b/.test((await head.getAttribute('class')) || '')) {
      const bySubject = page.waitForRequest(r => r.url().includes('sort=subject'))
      await page.locator('.message-list .head .col-subject button').click()
      await bySubject
      await expect(head).not.toHaveClass(/sorted/)
    }
    const byArrival = page.waitForRequest(r => r.url().includes('/api/messages?') && r.url().includes('sort=arrival'))
    await head.click()
    const first = new URL((await byArrival).url()).searchParams.get('dir')
    await expect(head).toHaveClass(/sorted/)
    // A second click reverses the direction.
    const other = first === 'asc' ? 'desc' : 'asc'
    const reversed = page.waitForRequest(r => r.url().includes('sort=arrival') && r.url().includes(`dir=${other}`))
    await head.click()
    await reversed
  })

  test('the Date column shows month, day and year', async ({ page }) => {
    const date = rows(page).first().locator('.col-date')
    await expect(date).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/)
    await expect(date).toHaveAttribute('title', /\d{4}, \d{1,2}:\d{2}/)
  })

  for (const where of ['options/display', 'compose']) {
    test(`the folder pane shows on /${where} and INBOX opens the list`, async ({ page }) => {
      await page.goto(`./${where}`)
      await expect(page).toHaveURL(new RegExp(`/${where}`))
      await expect(folderRow(page, 'INBOX')).toBeVisible({ timeout: 30000 })
      await expect(folderRow(page, 'Lists.FSB')).toBeVisible()
      // No folder is current outside the mail pages.
      await expect(page.locator('li.folder.current')).toHaveCount(0)
      await folderRow(page, 'INBOX').getByRole('link').click()
      await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX$/)
      await expect(rows(page).first()).toBeVisible()
      await expect(folderRow(page, 'INBOX')).toHaveClass(/current/)
    })
  }

  test('check for new mail in the top bar updates the counts and the open list', async ({ page }) => {
    const api = (path, data) => page.request.post(path, { headers: { 'X-Boomail': '1' }, data })
    const list = async folder => (await (await page.request.get(`api/messages?folder=${encodeURIComponent(folder)}&size=500`)).json()).messages
    await expect(toolbar(page).getByRole('button', { name: /refresh/i })).toHaveCount(0)
    const before = await rows(page).count()
    const biz = await list('Biz')
    const moved = biz[0]
    // Mark it unread so the INBOX unread count moves too.
    await api('api/messages/actions', { folder: 'Biz', uids: [moved.uid], action: 'unseen' })
    const badge = folderRow(page, 'INBOX').locator('.count')
    const unseen = async () => (await badge.count()) ? Number((await badge.first().innerText()).match(/\d+/)[0]) : 0
    const unseenBefore = await unseen()
    expect(Number.isInteger(unseenBefore)).toBe(true)
    expect((await api('api/messages/actions', { folder: 'Biz', uids: [moved.uid], action: 'move', target: 'INBOX' })).ok()).toBe(true)
    try {
      await expect(page.locator('.folder-pane button[title="Check all folders for new mail"]')).toHaveCount(0)
      // Just right of the Show folders toggle.
      const refresh = page.locator('.top-bar .sidebar-toggle + button')
      await expect(refresh).toHaveAttribute('title', 'Check all folders for new mail')
      const counts = page.waitForRequest(r => r.url().includes('/api/folders'))
      const rowsReq = page.waitForRequest(r => r.url().includes('/api/messages?') && r.url().includes('folder=INBOX'))
      await refresh.click()
      await counts
      await rowsReq
      await expect(rows(page)).toHaveCount(before + 1)
      await expect(rows(page).filter({ hasText: moved.subject })).toHaveCount(1)
      await expect.poll(unseen).toBe(unseenBefore + 1)
    } finally {
      const back = (await list('INBOX')).filter(m => m.subject === moved.subject).map(m => m.uid)
      if (back.length) await api('api/messages/actions', { folder: 'INBOX', uids: back, action: 'move', target: 'Biz' })
    }
  })

  test('clicking the open folder reloads it', async ({ page }) => {
    const reload = page.waitForRequest(r => r.url().includes('/api/messages?') && r.url().includes('folder=INBOX'))
    await folderRow(page, 'INBOX').getByRole('link').click()
    await reload
    await expect(rows(page).first()).toBeVisible()
  })

  test('the page list loads a page; Previous and Next sit at the ends', async ({ page }) => {
    // One page holds the INBOX at the default size: no page list.
    await expect(page.locator('.list-pager .range')).toContainText(/of \d/)
    await expect(page.locator('.list-pager .pages')).toHaveCount(0)

    // The smallest page size is 10 and the INBOX holds 20 messages, so move
    // the Lists.FSB messages in for a third page, and back at the end.
    const api = (method, path, data) => page.request[method](path, { headers: { 'X-Boomail': '1' }, data })
    const list = async folder => (await (await page.request.get(`api/messages?folder=${encodeURIComponent(folder)}&size=500`)).json()).messages
    const setSize = async size => {
      const doc = await (await page.request.get('api/prefs')).json()
      doc.display.pageSize = size
      expect((await api('put', 'api/prefs', doc)).ok()).toBe(true)
    }
    const fsb = await list('Lists.FSB')
    const subjects = new Set(fsb.map(m => m.subject))
    expect((await api('post', 'api/messages/actions', { folder: 'Lists.FSB', uids: fsb.map(m => m.uid), action: 'move', target: 'INBOX' })).ok()).toBe(true)
    await setSize(10)
    try {
      await page.reload()
      const pages = page.locator('.list-pager .pages')
      await expect(pages).toBeVisible()
      await expect(pages.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled()
      await expect(pages.locator('.page.current')).toHaveText('1')
      const total = Number((await page.locator('.list-pager .range').textContent()).match(/of ([\d,]+)/)[1].replace(/,/g, ''))
      expect(total).toBeGreaterThan(20)
      const three = pages.getByRole('link', { name: '3', exact: true })
      await expect(three).toHaveAttribute('title', 'Page 3')
      const loaded = page.waitForRequest(r => r.url().includes('/api/messages?') && r.url().includes('page=3') && r.url().includes('size=10'))
      await three.click()
      await loaded
      await expect(pages.locator('.page.current')).toHaveText('3')
      await expect(page.locator('.list-pager .range')).toContainText(/^21–\d+ of /)
      await expect(rows(page)).toHaveCount(total - 20)
      await expect(pages.getByRole('button', { name: 'Previous', exact: true })).toBeEnabled()
    } finally {
      await setSize(50)
      const back = (await list('INBOX')).filter(m => subjects.has(m.subject)).map(m => m.uid)
      if (back.length) await api('post', 'api/messages/actions', { folder: 'INBOX', uids: back, action: 'move', target: 'Lists.FSB' })
    }
  })


  test('marks the checked rows read and unread; there is no Flag', async ({ page }) => {
    await expect(toolbar(page).getByRole('button', { name: /flag/i })).toHaveCount(0)
    const first = rows(page).first()
    const third = rows(page).nth(2)
    const second = await rows(page).nth(1).getAttribute('class')
    await toggle(first)
    await box(third).click()
    await toolbar(page).getByRole('button', { name: 'Unread', exact: true }).click()
    await expect(first).toHaveClass(/unseen/)
    await expect(third).toHaveClass(/unseen/)
    // The unchecked row is left as it was.
    expect(await rows(page).nth(1).getAttribute('class')).toBe(second)
    await toolbar(page).getByRole('button', { name: 'Read', exact: true }).click()
    await expect(first).not.toHaveClass(/unseen/)
    await expect(third).not.toHaveClass(/unseen/)
  })

  test('moves a message and moves it back', async ({ page }) => {
    await openFolder(page, 'Biz')
    const before = await rows(page).count()
    const subject = (await rows(page).first().locator('.subject').textContent()).trim()
    await toggle(rows(page).first())
    await moveTo(page, 'Projects')
    await expect(rows(page)).toHaveCount(before - 1)
    await expect(page.getByText('Moved 1 message to Projects.')).toBeVisible()

    await openFolder(page, 'Projects')
    const moved = rows(page).filter({ hasText: subject })
    await expect(moved).toHaveCount(1)
    await toggle(moved)
    await moveTo(page, 'Biz')
    await expect(moved).toHaveCount(0)

    await openFolder(page, 'Biz')
    await expect(rows(page)).toHaveCount(before)
  })

  test('deletes to Trash and moves the message back', async ({ page }) => {
    await openFolder(page, 'Projects')
    const before = await rows(page).count()
    const subject = (await rows(page).first().locator('.subject').textContent()).trim()
    await toggle(rows(page).first())
    await toolbar(page).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(rows(page)).toHaveCount(before - 1)
    await expect(page.getByText('Moved 1 message to Trash.')).toBeVisible()

    await openFolder(page, 'INBOX.Trash')
    const deleted = rows(page).filter({ hasText: subject }).first()
    await toggle(deleted)
    await moveTo(page, 'Projects')
    await openFolder(page, 'Projects')
    await expect(rows(page)).toHaveCount(before)
  })

  test('has no Copy to action', async ({ page }) => {
    await toggle(rows(page).first())
    await expect(toolbar(page).getByRole('button', { name: /copy/i })).toHaveCount(0)
  })

  test('clicking the subject opens; clicking the date or the sender toggles', async ({ page }) => {
    const first = rows(page).first()
    await toggle(first)
    await expect(box(first)).toBeChecked()
    await expect(page).not.toHaveURL(/\/message/)
    await first.locator('.col-from').click()
    await expect(box(first)).not.toBeChecked()
    const uid = await first.getAttribute('data-uid')
    await expect(first.locator('a.subject')).toHaveAttribute('href', new RegExp(`/message\\?folder=INBOX&uid=${uid}`))
    await first.locator('a.subject').click()
    await expect(page).toHaveURL(new RegExp(`/message\\?folder=INBOX&uid=${uid}`))
  })

  test('the header checkbox checks all, clears all, and shows some', async ({ page }) => {
    const head = page.locator('.message-list .head input[type="checkbox"]')
    await head.check()
    const n = await rows(page).count()
    await expect(page.locator('.message-list .row .col-check input:checked')).toHaveCount(n)
    await toggle(rows(page).first())
    await expect(head).not.toBeChecked()
    expect(await head.evaluate(el => el.indeterminate)).toBe(true)
    await head.check()
    await head.uncheck()
    await expect(page.locator('.message-list .row .col-check input:checked')).toHaveCount(0)
  })

  test('a checked row looks like an unchecked one; keyboard focus shows an outline', async ({ page }) => {
    const bg = row => row.evaluate(el => getComputedStyle(el).backgroundColor)
    const optionOf = row => row.locator('xpath=..')
    const first = rows(page).nth(0)
    const third = rows(page).nth(2)
    await toggle(first)
    await expect(box(first)).toBeChecked()
    expect(await bg(first)).toBe(await bg(third))
    expect(await bg(optionOf(first))).toBe(await bg(optionOf(third)))
    // No focus outline after a mouse click; one after a key.
    const outline = row => optionOf(row).evaluate(el => getComputedStyle(el).outlineStyle)
    expect(await outline(first)).toBe('none')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => outline(rows(page).nth(1))).toBe('solid')
  })

  test('the bottom toggle checks all rows, in sync with the header', async ({ page }) => {
    const head = page.locator('.message-list .head input[type="checkbox"]')
    const foot = page.locator('.list-foot input[type="checkbox"]')
    const n = await rows(page).count()
    await foot.check()
    await expect(page.locator('.message-list .row .col-check input:checked')).toHaveCount(n)
    await expect(head).toBeChecked()
    await toggle(rows(page).first())
    await expect(foot).not.toBeChecked()
    expect(await foot.evaluate(el => el.indeterminate)).toBe(true)
    // The header checks all again; the bottom toggle then clears all.
    await head.click()
    await expect(foot).toBeChecked()
    expect(await foot.evaluate(el => el.indeterminate)).toBe(false)
    await foot.click()
    await expect(page.locator('.message-list .row .col-check input:checked')).toHaveCount(0)
    await expect(head).not.toBeChecked()
    expect(await head.evaluate(el => el.indeterminate)).toBe(false)
  })

  test('a subject in Drafts opens compose to continue the draft', async ({ page }) => {
    await openFolder(page, 'INBOX.Drafts')
    const first = rows(page).first()
    const subject = (await first.locator('a.subject').textContent()).trim()
    const uid = await first.getAttribute('data-uid')
    await first.locator('a.subject').click()
    await expect(page).toHaveURL(new RegExp(`/compose\\?mode=draft&folder=INBOX\\.Drafts&uid=${uid}`))
    await expect(page.getByLabel('Subject', { exact: true })).toHaveValue(subject)
  })

  test('Shift-click checks a range', async ({ page }) => {
    await toggle(rows(page).nth(1))
    await toggle(rows(page).nth(4), { modifiers: ['Shift'] })
    for (const i of [1, 2, 3, 4]) await expect(box(rows(page).nth(i))).toBeChecked()
    await expect(box(rows(page).nth(0))).not.toBeChecked()
    await expect(box(rows(page).nth(5))).not.toBeChecked()
    await box(rows(page).nth(6)).click({ modifiers: ['Shift'] })
    await expect(box(rows(page).nth(5))).toBeChecked()
    await expect(box(rows(page).nth(6))).toBeChecked()
  })

  test('opens a message in its own view and Back returns to the same row, still checked', async ({ page }) => {
    await openFolder(page, 'Biz')
    await toggle(rows(page).first())
    const target = rows(page).nth(1)
    const uid = await target.getAttribute('data-uid')
    await target.locator('a.subject').click()
    await expect(page).toHaveURL(new RegExp(`/message\\?folder=Biz&uid=${uid}`))
    await expect(page.locator('.message-list')).toHaveCount(0)
    await expect(folderRow(page, 'Biz')).toBeVisible()

    await page.goBack()
    await expect(page).toHaveURL(/folder=Biz/)
    const back = page.locator(`.message-list .row[data-uid="${uid}"]`)
    await expect(page.getByRole('listbox')).toBeFocused()
    // The list's cursor is on that row, but nothing marks it (no line on
    // the left; user decision).
    const option = await back.evaluate(el => el.closest('[role=option]').id)
    await expect(page.getByRole('listbox')).toHaveAttribute('aria-activedescendant', option)
    await expect(back).not.toHaveClass(/active/)
    expect(await back.evaluate(el => getComputedStyle(el).boxShadow)).toBe('none')
    await expect(box(rows(page).first())).toBeChecked()
    await expect(box(back)).not.toBeChecked()
  })

  test('arrow keys move the focus row, Space toggles it, Enter opens it', async ({ page }) => {
    await toggle(rows(page).first())
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    const third = rows(page).nth(2)
    // Moving does not change the checked rows.
    await expect(box(rows(page).first())).toBeChecked()
    await expect(box(third)).not.toBeChecked()
    await page.keyboard.press(' ')
    await expect(box(third)).toBeChecked()
    await expect(box(rows(page).first())).toBeChecked()
    const uid = await third.getAttribute('data-uid')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/message\\?folder=INBOX&uid=${uid}`))
  })
})

test.describe('folder pane subscriptions', () => {
  test('an unsubscribed folder is not in the pane or the Move dropdown', async ({ page }) => {
    // The fake user ann has an unsubscribed folder "Old".
    await login(page, { user: process.env.BOOMAIL_E2E_ANN_USER || 'ann@example.com', password: process.env.BOOMAIL_E2E_ANN_PASSWORD || 'ann' })
    await page.goto('./')
    await expect(folderRow(page, 'INBOX')).toBeVisible({ timeout: 60000 })
    await expect(folderRow(page, 'Archive')).toBeVisible()
    await expect(folderRow(page, 'Old')).toHaveCount(0)
    await expect(toolbar(page).getByLabel('Move to folder').locator('option', { hasText: /^\s*Old$/ })).toHaveCount(0)
  })
})

test.describe('mail list on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test.beforeEach(async ({ page }) => {
    await login(page, { user: USER, password: PASSWORD })
    await page.goto('./')
    await expect(rows(page).first()).toBeVisible({ timeout: 60000 })
  })

  test('rows show the subject on a second line and tapping it opens the message', async ({ page }) => {
    const first = rows(page).first()
    const subject = first.locator('a.subject')
    await expect(subject).toBeVisible()
    const s = await subject.boundingBox()
    const r = await first.boundingBox()
    // The subject sits below the sender line and is wide enough to read.
    expect(s.y).toBeGreaterThan(r.y + r.height / 3)
    expect(s.width).toBeGreaterThan(150)
    expect(s.x + s.width).toBeLessThanOrEqual(390 + 0.5)
    await expect(first.locator('.col-from')).toBeVisible()
    await expect(first.locator('.col-date')).toBeVisible()
    await expect(page.locator('.message-list .head')).toBeHidden()
    const uid = await first.getAttribute('data-uid')
    await subject.click()
    await expect(page).toHaveURL(new RegExp(`/message\\?folder=INBOX&uid=${uid}`))
  })

  test('the bottom row is one line on a big folder: icon-only Previous and Next, fewer page numbers', async ({ page }) => {
    // A big folder: the server says the INBOX holds 178 pages.
    // Every page shows the INBOX's first page of rows.
    await page.route('**/api/messages?**', async route => {
      const url = new URL(route.request().url())
      const n = Number(url.searchParams.get('page') || 1)
      url.searchParams.set('page', '1')
      const res = await route.fetch({ url: url.toString() })
      const body = await res.json()
      await route.fulfill({ response: res, json: { ...body, page: n, total: 178 * body.size } })
    })
    await page.reload()
    const foot = page.locator('.list-foot')
    const pages = foot.locator('.pages')
    await expect(pages).toBeVisible()
    await pages.getByRole('link', { name: '2', exact: true }).click()
    await expect(pages.locator('.page.current')).toHaveText('2')
    await expect(pages.locator('.page, .gap')).toHaveText(['1', '2', '3', '...', '178'])
    for (const [name, title] of [['Go to the previous page.', 'Go to the previous page.'], ['Go to the next page.', 'Go to the next page.']]) {
      const b = pages.getByRole('button', { name, exact: true })
      await expect(b).toHaveAttribute('title', title)
      await expect(b).toHaveText('')
    }
    // Select all keeps its name and tooltip; only its box shows.
    await expect(foot.getByRole('checkbox', { name: 'Select all' })).toBeVisible()
    // The page size is in Options on a phone.
    await expect(foot.locator('.size')).toBeHidden()
    const items = foot.locator('.select-all input, .range, .pages > *')
    const boxes = (await items.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, right: r.right, w: r.width } }))).filter(b => b.w > 0)
    expect(boxes.length).toBeGreaterThan(5)
    const mids = boxes.map(b => (b.top + b.bottom) / 2)
    expect(Math.max(...mids) - Math.min(...mids)).toBeLessThan(6)
    expect(Math.max(...boxes.map(b => b.right))).toBeLessThanOrEqual(390)
    await page.unroute('**/api/messages?**')
  })

  test('nothing scrolls sideways', async ({ page }) => {
    const sideways = () => page.evaluate(() => {
      const wide = [...document.querySelectorAll('body *')].filter(el => {
        const s = getComputedStyle(el)
        return el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(s.overflowX)
      })
      return { doc: document.documentElement.scrollWidth > window.innerWidth, wide: wide.map(el => el.className) }
    })
    expect(await sideways()).toEqual({ doc: false, wide: [] })
    for (const sel of ['.list-toolbar', '.list-pager', '.message-list']) {
      const b = await page.locator(sel).first().boundingBox()
      expect(b.x + b.width, sel).toBeLessThanOrEqual(390 + 0.5)
    }
  })
})
