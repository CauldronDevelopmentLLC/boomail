// Reader on the fake backend (track R2): HTML in a sandboxed iframe, remote
// images, cid images, read receipt prompt, view source, the Mailing List
// row, Move with the folder dropdown, dark theme colours and the print view.
//
// Login: the fake jo user, whose INBOX holds the HTML, cid and
// receipt fixtures. The fake mail store keeps changes for the life of the
// dev server, so each test puts back what it changes.

import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const USER = process.env.BOOMAIL_E2E_READER_USER || 'jo@example.com'
const PASSWORD = process.env.BOOMAIL_E2E_READER_PASSWORD || 'boo'

const rows = page => page.locator('.message-list .row')
const reader = page => page.locator('.reader-pane')
const readerTools = page => reader(page).getByRole('toolbar')
const frame = page => reader(page).locator('iframe.html')

// Inside the HTML message frame: no vertical scroll, and no body margin.
async function frameFits(page) {
  const inner = await (await frame(page).elementHandle()).contentFrame()
  return inner.evaluate(() => {
    const root = document.documentElement
    return root.scrollHeight <= root.clientHeight && getComputedStyle(document.body).marginTop === '0px'
  })
}

async function openFolder(page, path) {
  await page.goto(`./?folder=${encodeURIComponent(path)}`)
  await expect(rows(page).first()).toBeVisible()
}

// Finds a message by subject through the API and opens the message view at
// /message?folder=&uid=.
async function openMessage(page, subject, folder = 'INBOX') {
  const res = await page.request.get(`api/messages?folder=${encodeURIComponent(folder)}&size=500&sort=arrival&dir=asc`)
  expect(res.ok()).toBe(true)
  const m = (await res.json()).messages.find(x => x.subject === subject)
  expect(m, `${subject} in ${folder}`).toBeTruthy()
  await page.goto(`./message?folder=${encodeURIComponent(folder)}&uid=${m.uid}`)
  await expect(reader(page).locator('.subject')).toHaveText(subject)
  return m.uid
}

// Buttons in the message view that show text (labels hidden for screen
// readers only are 1 px wide); each button and tab must have a tooltip. The
// HTML / Plain text tabs keep their words on phones (they have no icons).
function textShown(page) {
  return page.locator('.message-view').evaluate(view => {
    const out = []
    for (const el of view.querySelectorAll('button, [role="tab"]')) {
      if (!el.getBoundingClientRect().width) continue
      if (!(el.getAttribute('title') || '').trim()) out.push(`no title: ${el.outerHTML.slice(0, 80)}`)
      if (el.getAttribute('role') === 'tab') continue
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent.trim()) continue
        // A label hidden for screen readers sits in a 1 px box.
        const box = n.parentElement.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(n)
        const r = range.getBoundingClientRect()
        if (Math.min(box.width, r.width) > 1 && Math.min(box.height, r.height) > 1) out.push(`${el.getAttribute('title')}: ${n.textContent.trim()}`)
      }
    }
    return out
  })
}

test.describe('mail reader', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, { user: USER, password: PASSWORD })
  })

  test('opens from the list, keeps the folder pane, and Back returns', async ({ page }) => {
    await openFolder(page, 'INBOX')
    const row = rows(page).filter({ hasText: 'Lunch on Friday?' }).first()
    const uid = await row.getAttribute('data-uid')
    await row.dblclick()
    await expect(page).toHaveURL(new RegExp(`/message\\?folder=INBOX&uid=${uid}$`))
    await expect(reader(page).locator('.subject')).toHaveText('Lunch on Friday?')
    await expect(page.locator('li.folder[data-path="INBOX"]')).toBeVisible()
    await expect(page.locator('.message-list')).toHaveCount(0)
    // No Flag or Unflag in the message view (user decision).
    await expect(readerTools(page).getByRole('button', { name: /flag/i })).toHaveCount(0)
    await readerTools(page).getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page).toHaveURL(/\?folder=INBOX$|\/boomail\/$|\/boomail\/\?folder=INBOX/)
    await expect(rows(page).first()).toBeVisible()
  })

  test('keys move through the list order and Escape goes back', async ({ page }) => {
    await openFolder(page, 'INBOX')
    const uids = (await rows(page).evaluateAll(els => els.map(e => Number(e.dataset.uid))))
    await rows(page).nth(1).dblclick()
    await expect(page).toHaveURL(new RegExp(`uid=${uids[1]}$`))
    await expect(reader(page).locator('.subject')).not.toHaveText('')
    await page.keyboard.press('j')
    await expect(page).toHaveURL(new RegExp(`uid=${uids[2]}$`))
    await page.keyboard.press('k')
    await expect(page).toHaveURL(new RegExp(`uid=${uids[1]}$`))
    await page.keyboard.press('k')
    await expect(page).toHaveURL(new RegExp(`uid=${uids[0]}$`))
    await page.keyboard.press('Escape')
    await expect(rows(page).first()).toBeVisible()
  })

  test('HTML shows in a sandboxed iframe with remote images hidden', async ({ page }) => {
    await openMessage(page, 'This week: tiny servers and big batteries')
    await expect(frame(page)).toHaveAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    const sandbox = await frame(page).getAttribute('sandbox')
    expect(sandbox).not.toContain('allow-scripts')

    const body = page.frameLocator('.reader-pane iframe.html')
    await expect(body.getByRole('heading', { name: 'Tiny servers' })).toBeVisible()
    await expect.poll(() => frameFits(page)).toBe(true)
    await expect(body.locator('img[src^="https:"], img[src^="http:"]')).toHaveCount(0)
    // The Images button sits in the toolbar; there is no hidden-images text.
    const show = readerTools(page).getByRole('button', { name: 'Images' })
    await expect(show).toBeVisible()
    await expect(show).toHaveAttribute('title', 'Show the remote images in this message.')
    await expect(reader(page).getByText(/images are hidden/i)).toHaveCount(0)

    const link = body.getByRole('link', { name: 'Read more' })
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')

    await expect(show).toHaveAttribute('aria-pressed', 'false')
    await show.click()
    const hide = readerTools(page).getByRole('button', { name: 'Images' })
    await expect(hide).toHaveAttribute('aria-pressed', 'true')
    await expect(body.locator('img[src^="https://img.gadgets.example.net/"]')).toHaveCount(1)
    // http: images stay blocked.
    await expect(body.locator('img[src^="http://"]')).toHaveCount(0)
    // Still no inner scrollbar once the images take up room.
    await expect.poll(() => frameFits(page)).toBe(true)

    // Hide them again: the toggle is no longer pressed.
    await hide.click()
    await expect(readerTools(page).getByRole('button', { name: 'Images' })).toHaveAttribute('aria-pressed', 'false')
    await expect(body.locator('img[src^="https:"]')).toHaveCount(0)
  })

  test('Show images keeps its state through Plain text', async ({ page }) => {
    await openMessage(page, 'This week: tiny servers and big batteries')
    const body = page.frameLocator('.reader-pane iframe.html')
    await readerTools(page).getByRole('button', { name: 'Images' }).click()
    const hide = readerTools(page).getByRole('button', { name: 'Images' })
    await expect(hide).toHaveAttribute('aria-pressed', 'true')

    // Plain text: greyed out, still pressed, still Images.
    await reader(page).getByRole('tab', { name: 'Plain text' }).click()
    await expect(reader(page).getByText('fits in a matchbox')).toBeVisible()
    await expect(hide).toBeDisabled()
    await expect(hide).toHaveAttribute('aria-pressed', 'true')
    await expect(hide).toHaveAttribute('title', 'Images show only in the HTML view.')

    // Back to HTML: the images show.
    await reader(page).getByRole('tab', { name: 'HTML' }).click()
    await expect(hide).toBeEnabled()
    await expect(hide).toHaveAttribute('aria-pressed', 'true')
    await expect(body.locator('img[src^="https://img.gadgets.example.net/"]')).toHaveCount(1)
  })

  test('cid images load from the part URL', async ({ page }) => {
    await openMessage(page, 'Photo from the garden')
    const img = page.frameLocator('.reader-pane iframe.html').getByRole('img', { name: 'tomato' })
    await expect(img).toHaveAttribute('src', /api\/message\/part\?/)
    await expect.poll(() => img.evaluate(el => el.naturalWidth)).toBeGreaterThan(0)
    await expect.poll(() => frameFits(page)).toBe(true)
  })

  test('asks before sending a read receipt', async ({ page }) => {
    await openMessage(page, 'Please confirm: new door codes')
    await expect(reader(page).getByText('Office Manager asks for a read receipt.')).toBeVisible()
    await reader(page).getByRole('button', { name: 'Ignore' }).click()
    await expect(reader(page).getByText('asks for a read receipt')).toHaveCount(0)
  })

  test('views the source', async ({ page }) => {
    await openMessage(page, 'Lunch on Friday?')
    await readerTools(page).getByRole('button', { name: 'Raw', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Message source' })
    await expect(dialog).toContainText('Message-ID: <lunch-1@example.com>')
    await dialog.getByRole('button', { name: 'Close' }).last().click()
    await expect(dialog).toHaveCount(0)
  })

  test('shows the Mailing List row and no Reply-To line', async ({ page }) => {
    await openMessage(page, '[FSB] Meeting moved to Thursday', 'Lists.FSB')
    const header = reader(page).locator('.reader-header')
    await expect(header.locator('dt', { hasText: 'Mailing List:' })).toBeVisible()
    await expect(header.locator('dd.list')).toHaveText('List Archives | Post to List | Reply to List | Unsubscribe')
    await expect(header.locator('dt', { hasText: /^Reply to$/ })).toHaveCount(0)
    const archive = header.getByRole('link', { name: 'List Archives', exact: true })
    await expect(archive).toHaveAttribute('href', 'https://lists.example.org/pipermail/fsb/')
    await expect(archive).toHaveAttribute('target', '_blank')
    const unsub = header.getByRole('link', { name: 'Unsubscribe', exact: true })
    await expect(unsub).toHaveAttribute('href', 'https://lists.example.org/mailman/options/fsb')
    await expect(unsub).toHaveAttribute('title', 'Stop getting mail from this list.')
    await header.getByRole('link', { name: 'Post to List', exact: true }).click()
    await expect(page).toHaveURL(/\/compose\?mode=new&to=fsb%40lists\.example\.org/)
  })

  test('has no Delete and next button', async ({ page }) => {
    await openMessage(page, 'Lunch on Friday?')
    await expect(readerTools(page).getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    await expect(readerTools(page).getByRole('button', { name: /delete and next/i })).toHaveCount(0)
  })

  test('Move goes back to the same page of the list, without the message', async ({ page }) => {
    // Page 2 of INBOX at 10 a page (INBOX holds 20 messages).
    const api = (method, path, data) => page.request[method](path, { headers: { 'X-Boomail': '1' }, data })
    const doc = await (await page.request.get('api/prefs')).json()
    const size = doc.display.pageSize
    const setSize = async n => expect((await api('put', 'api/prefs', { ...doc, display: { ...doc.display, pageSize: n } })).ok()).toBe(true)
    await setSize(10)
    let subject = ''
    try {
      await openFolder(page, 'INBOX')
      const pages = page.locator('.list-pager .pages')
      await pages.getByRole('link', { name: '2', exact: true }).click()
      await expect(pages.locator('.page.current')).toHaveText('2')
      const row = rows(page).first()
      subject = (await row.locator('.subject').textContent()).trim()
      await row.dblclick()
      await expect(page).toHaveURL(/\/message\?folder=INBOX&uid=\d+$/)
      const move = readerTools(page).getByRole('button', { name: 'Move to', exact: true })
      const target = readerTools(page).getByRole('combobox', { name: 'Move to folder' })
      // Move waits for a folder; the dropdown leaves out this folder.
      await expect(move).toBeDisabled()
      await expect(target.locator('option', { hasText: /^INBOX$/ })).toHaveCount(0)
      await target.selectOption({ label: 'Biz' })
      await move.click()
      await expect(page.getByText('Moved to Biz.')).toBeVisible()
      // Back on the list, on page 2, without the message.
      await expect(page).not.toHaveURL(/\/message/)
      await expect(page.locator('.message-list')).toBeVisible()
      await expect(pages.locator('.page.current')).toHaveText('2')
      await expect(rows(page).first()).toBeVisible()
      await expect(rows(page).filter({ hasText: subject })).toHaveCount(0)
    } finally {
      await setSize(size)
      if (subject) {
        const biz = (await (await page.request.get('api/messages?folder=Biz&size=500')).json()).messages
        const uids = biz.filter(m => m.subject === subject).map(m => m.uid)
        if (uids.length) expect((await api('post', 'api/messages/actions', { folder: 'Biz', uids, action: 'move', target: 'INBOX' })).ok()).toBe(true)
      }
    }
  })

  test('Delete goes back to the list, without the message', async ({ page }) => {
    const subject = 'Order shipped'
    const api = (method, path, data) => page.request[method](path, { headers: { 'X-Boomail': '1' }, data })
    await openMessage(page, subject)
    try {
      await readerTools(page).getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page.getByText('Message deleted.')).toBeVisible()
      await expect(page).toHaveURL(/\/\?folder=INBOX$/)
      await expect(rows(page).first()).toBeVisible()
      await expect(rows(page).filter({ hasText: subject })).toHaveCount(0)
    } finally {
      const trash = (await (await page.request.get('api/messages?folder=INBOX.Trash&size=500')).json()).messages
      const uids = trash.filter(m => m.subject === subject).map(m => m.uid)
      if (uids.length) expect((await api('post', 'api/messages/actions', { folder: 'INBOX.Trash', uids, action: 'move', target: 'INBOX' })).ok()).toBe(true)
    }
  })

  test('opens the print view', async ({ page, context }) => {
    await context.addInitScript(() => { window.print = () => { window.__printed = true } })
    await openMessage(page, 'Lunch on Friday?')
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      readerTools(page).getByRole('button', { name: 'Print', exact: true }).click()
    ])
    await expect(popup).toHaveURL(/\/message\/print\?folder=INBOX&uid=\d+/)
    await expect(popup.locator('.print-view .subject')).toHaveText('Lunch on Friday?')
    // The bare layout: no top bar or nav around the print view.
    await expect(popup.locator('.layout-bare .print-view')).toBeVisible()
    await expect(popup.locator('header.top-bar')).toHaveCount(0)
    await expect(popup.getByRole('button', { name: /sign out/i })).toHaveCount(0)
    await expect.poll(() => popup.evaluate(() => window.__printed === true)).toBe(true)
  })

  test('dark theme: plain text and plain HTML use the theme colours', async ({ page }) => {
    const doc = await (await page.request.get('api/prefs')).json()
    const before = doc.display.theme
    const put = theme => page.request.put('api/prefs', { headers: { 'X-Boomail': '1' }, data: { ...doc, display: { ...doc.display, theme } } })
    expect((await put('dark')).ok()).toBe(true)
    try {
      const dark = rgb => {
        const [r, g, b] = rgb.match(/\d+/g).map(Number)
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.35
      }
      await openMessage(page, 'Lunch on Friday?')
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      const text = reader(page).locator('.reader-body .text')
      await expect(text).toBeVisible()
      expect(dark(await reader(page).locator('.reader-body').evaluate(el => getComputedStyle(el).backgroundColor))).toBe(true)
      expect(dark(await text.evaluate(el => getComputedStyle(el).color))).toBe(false)

      // HTML without colours of its own follows the theme too.
      await openMessage(page, 'Photo from the garden')
      const inner = await (await frame(page).elementHandle()).contentFrame()
      await expect.poll(() => inner.evaluate(() => getComputedStyle(document.body).backgroundColor).then(dark)).toBe(true)
    } finally {
      await put(before)
    }
  })

  test('a draft offers Edit draft instead of Reply and Forward', async ({ page }) => {
    await openMessage(page, 'Re: Recipe: chili', 'INBOX.Drafts')
    const edit = readerTools(page).getByRole('button', { name: 'Edit draft', exact: true })
    await expect(edit).toBeVisible()
    await expect(edit).toHaveAttribute('title', 'Continue editing this draft.')
    await expect(readerTools(page).getByRole('button', { name: /^(reply|reply all|forward)$/i })).toHaveCount(0)
    await edit.click()
    await expect(page).toHaveURL(/\/compose\?mode=draft&folder=INBOX\.Drafts&uid=\d+$/)
  })

  test('a message outside Drafts has Reply and no Edit draft', async ({ page }) => {
    await openMessage(page, 'Lunch on Friday?')
    await expect(readerTools(page).getByRole('button', { name: 'Reply', exact: true })).toBeVisible()
    await expect(readerTools(page).getByRole('button', { name: 'Edit draft' })).toHaveCount(0)
  })

  test('Show images is greyed out on a plain-text message', async ({ page }) => {
    await openMessage(page, 'Lunch on Friday?')
    const show = readerTools(page).getByRole('button', { name: 'Images' })
    await expect(show).toBeDisabled()
    await expect(show).toHaveAttribute('title', 'This message has no remote images.')
  })

  test('every toolbar control has the same height', async ({ page }) => {
    await openMessage(page, 'This week: tiny servers and big batteries')
    const heights = await readerTools(page).locator('button, select').evaluateAll(els =>
      els.filter(e => e.offsetParent !== null).map(e => ({ what: e.getAttribute('data-action') || e.tagName, h: e.getBoundingClientRect().height })))
    expect(heights.length).toBeGreaterThan(8)
    const min = Math.min(...heights.map(x => x.h))
    const max = Math.max(...heights.map(x => x.h))
    expect(max - min, JSON.stringify(heights)).toBeLessThanOrEqual(1)
  })

  test('fits a 390 px phone: icons only, nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openMessage(page, 'This week: tiny servers and big batteries')
    const sideways = await page.evaluate(() => {
      const out = []
      for (const sel of ['html', '.reader-pane', '.reader-toolbar', '.reader-header', '.reader-body']) {
        const el = document.querySelector(sel)
        if (el && el.scrollWidth > el.clientWidth + 1) out.push(`${sel} ${el.scrollWidth} > ${el.clientWidth}`)
      }
      return out
    })
    expect(sideways).toEqual([])
    // Icons only: no button or tab shows text; each keeps a tooltip and a name.
    expect(await textShown(page)).toEqual([])
    // Only Back and the More menu; the rest is in the menu.
    await expect(readerTools(page).getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(readerTools(page).getByRole('button', { name: 'More actions', exact: true })).toBeVisible()
    for (const name of ['Reply', 'Delete', 'Move to', 'Images', 'Print']) {
      await expect(readerTools(page).getByRole('button', { name, exact: true })).toBeHidden()
    }
    for (const name of ['HTML', 'Plain text']) await expect(reader(page).getByRole('tab', { name, exact: true })).toBeVisible()
    // The header keeps bold labels and a background of its own.
    const header = reader(page).locator('.reader-header')
    const dt = header.locator('dt').first()
    expect(await dt.evaluate(e => getComputedStyle(e).fontWeight)).toBe('700')
    const bar = await readerTools(page).boundingBox()
    const tallest = await readerTools(page).locator('button').first().boundingBox()
    // One line.
    expect(bar.height).toBeLessThan(tallest.height * 2)
  })

  test('phone: the read receipt buttons show icons only', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openMessage(page, 'Please confirm: new door codes')
    await expect(reader(page).getByRole('button', { name: 'Ignore', exact: true })).toBeVisible()
    await expect(reader(page).getByRole('button', { name: 'Send receipt', exact: true })).toBeVisible()
    expect(await textShown(page)).toEqual([])
  })

  test('phone: images in an HTML message keep their shape', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    // The message's HTML swapped for wide images with fixed heights, as
    // newsletters send them: inline style, attributes, and a spacer.
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    await page.route(/\/api\/message\?/, async route => {
      const res = await route.fetch()
      const m = await res.json()
      m.html = `<p>Wide images</p><img src="${png}" width="600" height="300" alt="a">` +
        `<img src="${png}" style="width:600px;height:300px" alt="b">` +
        `<table width="640"><tr><td><img src="${png}" style="width:600px;height:300px" alt="d"></td></tr></table>` +
        `<img src="${png}" width="1" height="20" alt="c">`
      m.show = 'html'
      await route.fulfill({ response: res, json: m })
    })
    await openMessage(page, 'This week: tiny servers and big batteries')
    const inner = await (await frame(page).elementHandle()).contentFrame()
    const size = id => inner.evaluate(id => {
      const r = document.querySelector(`img[alt="${id}"]`).getBoundingClientRect()
      return { w: r.width, h: r.height }
    }, id)
    // a and b shrink to the frame; d keeps the width its 640 px layout table
    // gives it.
    for (const id of ['a', 'b']) await expect.poll(async () => (await size(id)).w).toBeLessThan(390)
    for (const id of ['a', 'b', 'd']) {
      const { w, h } = await size(id)
      expect(w / h, id).toBeGreaterThan(2 * 0.98)
      expect(w / h, id).toBeLessThan(2 * 1.02)
    }
    expect(await size('c')).toEqual({ w: 1, h: 20 })
  })

  test('desktop: toolbar buttons keep their labels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openMessage(page, 'Lunch on Friday?')
    for (const name of ['Delete', 'Move to', 'Reply', 'Images']) {
      const label = readerTools(page).getByRole('button', { name, exact: true }).locator('.bm-button__label')
      await expect(label).toBeVisible()
      expect((await label.boundingBox()).width).toBeGreaterThan(10)
    }
    // On the right, Delete last: Images, Raw, Print, Read, Move to and its
    // folder dropdown, Delete. One gap between every two controls.
    const sels = ['[data-action="back"]', '[data-action="reply"]', '[data-action="show-images"]', '[data-action="source"]', '[data-action="print"]',
      '[data-action="unseen"]', '.move-go', '.move-target', '[data-action="delete"]']
    const boxes = []
    for (const sel of sels) boxes.push(await readerTools(page).locator(sel).first().boundingBox())
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].x, sels[i]).toBeGreaterThan(boxes[i - 1].x)
    const bar = await readerTools(page).boundingBox()
    const last = boxes.at(-1)
    expect(bar.x + bar.width - (last.x + last.width), 'Delete at the right').toBeLessThan(16)
    // Equal gaps inside the right-hand run (Images to Delete) and the left one.
    const gaps = []
    for (let i = 3; i < boxes.length; i++) gaps.push(Math.round(boxes[i].x - (boxes[i - 1].x + boxes[i - 1].width)))
    gaps.push(Math.round(boxes[1].x - (boxes[0].x + boxes[0].width)))
    expect(new Set(gaps).size, JSON.stringify(gaps)).toBe(1)
    // The HTML and Plain text tabs: plain tabs, text only, as before.
    await openMessage(page, 'This week: tiny servers and big batteries')
    const tab = reader(page).getByRole('tab', { name: 'Plain text', exact: true })
    expect((await tab.locator('span').last().boundingBox()).width).toBeGreaterThan(10)
    await expect(tab.locator('.bm-icon')).toHaveCount(0)
    expect(await tab.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('0px')
  })

  test('the Read / Unread toggle shows the state, switches it, and the INBOX count follows', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const subject = 'Lunch on Friday?'
    const uid = await openMessage(page, subject)
    const badge = page.locator('li.folder[data-path="INBOX"] .count')
    const unseen = async () => (await badge.count()) ? Number((await badge.first().innerText()).match(/\d+/)[0]) : 0
    const toggle = readerTools(page).locator('[data-action="unseen"]')
    // Opening marks it read: the toggle shows Read; desktop shows the words Read, Raw and Print.
    await expect(toggle).toHaveText('Read')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(readerTools(page).locator('[data-action="source"]')).toHaveText('Raw')
    await expect(readerTools(page).locator('[data-action="print"]')).toHaveText('Print')
    await expect(readerTools(page).locator('[data-action="source"]')).toHaveAttribute('title', 'Show the raw message.')
    const before = await unseen()
    try {
      await toggle.click()
      await expect(toggle).toHaveText('Unread')
      await expect(toggle).toHaveAttribute('aria-pressed', 'true')
      await expect(toggle).toHaveAttribute('title', 'Mark this message read again.')
      await expect.poll(unseen).toBe(before + 1)
      // Staying on the page does not mark it read again.
      await page.waitForTimeout(500)
      await expect(toggle).toHaveText('Unread')
      await toggle.click()
      await expect(toggle).toHaveText('Read')
      await expect(toggle).toHaveAttribute('aria-pressed', 'false')
      await expect.poll(unseen).toBe(before)
    } finally {
      await page.request.post('api/messages/actions', { headers: { 'X-Boomail': '1' }, data: { folder: 'INBOX', uids: [uid], action: 'seen' } })
    }
  })

  test('the header is a shaded block with bold, right-aligned labels', async ({ page }) => {
    await openMessage(page, 'Lunch on Friday?')
    const header = reader(page).locator('.reader-header')
    await expect(header.locator('dt')).toHaveText(['Subject:', 'From:', 'To:', 'Date:'])
    const look = await header.evaluate(h => {
      const body = document.querySelector('.reader-body')
      const dts = [...h.querySelectorAll('dt')].map(d => d.getBoundingClientRect())
      const dd = h.querySelector('dd').getBoundingClientRect()
      const dt = getComputedStyle(h.querySelector('dt'))
      return {
        bg: getComputedStyle(h).backgroundColor,
        bodyBg: getComputedStyle(body).backgroundColor,
        weight: dt.fontWeight,
        align: dt.textAlign,
        rightEdges: new Set(dts.map(r => Math.round(r.right))).size,
        indent: dts[0].left - h.getBoundingClientRect().left,
        valuesAfter: dd.left > Math.max(...dts.map(r => r.right))
      }
    })
    expect(look.bg).not.toBe(look.bodyBg)
    expect(look.bg).not.toBe('rgba(0, 0, 0, 0)')
    expect(look.weight).toBe('700')
    expect(look.align).toBe('right')
    expect(look.rightEdges).toBe(1)
    expect(look.indent).toBeGreaterThan(4)
    expect(look.valuesAfter).toBe(true)
  })
})
