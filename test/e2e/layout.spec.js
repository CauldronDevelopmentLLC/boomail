// The shell on a phone and on a desktop: no sideways scrolling on any page,
// the folder sidebar as a drawer on the phone, and the sidebar toggle on
// the desktop (remembered for the browser session).
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }
const PAGES = ['./', './options/display', './compose', './folders', './search']

// Fails with the elements that stick out on the right, to show the cause.
async function expectNoSidewaysScroll(page, what) {
  const r = await page.evaluate(() => {
    const doc = document.documentElement
    const width = doc.clientWidth
    const out = []
    for (const el of document.body.querySelectorAll('*')) {
      const b = el.getBoundingClientRect()
      if (b.width && b.right > width + 1 && getComputedStyle(el).position !== 'fixed') {
        out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} right=${Math.round(b.right)}`)
      }
    }
    return { scroll: Math.max(doc.scrollWidth, document.body.scrollWidth), width, out: out.slice(0, 8) }
  })
  expect(r.scroll, `${what}: sideways scroll; sticking out: ${r.out.join(', ')}`).toBeLessThanOrEqual(r.width)
}

const toggle = page => page.locator('.top-bar .sidebar-toggle')

// Show folders sits right after the BooMail brand, pressed while the folders show.
async function expectToggle(page, shown) {
  await expect(toggle(page)).toHaveAttribute('aria-pressed', String(shown))
  await expect(toggle(page)).toHaveAttribute('title', shown ? 'Hide folders' : 'Show folders')
}

async function expectAfterBrand(page) {
  const brand = await page.locator('.top-bar a.brand').boundingBox()
  const t = await toggle(page).boundingBox()
  const check = await page.locator('.top-bar .sidebar-toggle + button').boundingBox()
  expect(t.x).toBeGreaterThan(brand.x + brand.width - 1)
  expect(Math.abs((t.y + t.height / 2) - (brand.y + brand.height / 2))).toBeLessThan(4)
  expect(check.x).toBeGreaterThan(t.x + t.width - 1)
  await expect(page.locator('.top-bar .sidebar-toggle + button')).toHaveAttribute('title', 'Check all folders for new mail')
}
const sidebarPane = page => page.locator('#bm-sidebar')

test.describe('phone', () => {
  test.use({ viewport: PHONE })

  test('no page scrolls sideways', async ({ page }) => {
    await login(page)
    for (const p of PAGES) {
      await page.goto(p)
      await expect(page.locator('.top-bar')).toBeVisible()
      await expectNoSidewaysScroll(page, `${p} at 390 px`)
    }
  })

  test('the sidebar starts closed and opens as a drawer over the page', async ({ page }) => {
    await login(page)
    await page.goto('./options/display')
    await expect(sidebarPane(page)).toBeHidden()
    // The page uses the whole width.
    const main = await page.locator('.two-pane .pane.main').boundingBox()
    expect(main.x).toBeLessThanOrEqual(1)
    expect(Math.round(main.width)).toBeGreaterThanOrEqual(PHONE.width - 1)

    await expectAfterBrand(page)
    await expectToggle(page, false)
    await toggle(page).click()
    await expect(sidebarPane(page)).toBeVisible()
    await expectToggle(page, true)
    await expect(page.locator('.two-pane .backdrop')).toBeVisible()
    await expectNoSidewaysScroll(page, 'open drawer')

    // A tap on the backdrop closes it.
    await page.locator('.two-pane .backdrop').click({ position: { x: PHONE.width - 20, y: 300 } })
    await expect(sidebarPane(page)).toBeHidden()
    await expectToggle(page, false)

    // A tap on a folder opens it and closes the drawer.
    await toggle(page).click()
    await sidebarPane(page).getByText('INBOX', { exact: true }).first().click()
    await expect(page).toHaveURL(/\/boomail\/(\?.*)?$/)
    await expect(sidebarPane(page)).toBeHidden()
  })
})

// The label's middle lies within the control's height: one line.
async function expectSameLine(page, label, control, what) {
  const l = await label.boundingBox()
  const c = await control.boundingBox()
  const mid = l.y + Math.min(l.height, 24) / 2
  expect(mid, `${what}: label beside its control`).toBeGreaterThan(c.y)
  expect(mid, `${what}: label beside its control`).toBeLessThan(c.y + c.height)
  expect(l.x + l.width, `${what}: label left of its control`).toBeLessThanOrEqual(c.x + 1)
}

const foldersWidth = async page => (await (await page.request.get('api/prefs')).json()).layout.foldersWidth

test.describe('phone edges, fields and top bar', () => {
  test.use({ viewport: PHONE })

  test('the top bar is one line of icons; Sign out and Check keep their names as tooltips', async ({ page }) => {
    await login(page)
    for (const p of PAGES) {
      await page.goto(p)
      const bar = page.locator('.top-bar')
      await expect(bar).toBeVisible()
      expect((await bar.boundingBox()).height, `${p}: one line`).toBeLessThanOrEqual(44)
      await expectNoSidewaysScroll(page, `${p} top bar`)
    }
    const signOut = page.getByRole('button', { name: 'Sign out' })
    await expect(signOut).toHaveAttribute('title', 'Sign out')
    // The kit's bm-compact-on-phone keeps the label for screen readers in a 1 px box.
    expect((await signOut.locator('.bm-button__label').boundingBox()).width).toBeLessThanOrEqual(1)
    const check = page.locator('.top-bar .sidebar-toggle + button')
    await expect(check).toHaveAttribute('title', 'Check all folders for new mail')
    await expect(check).toHaveText('')
    await expect(page.locator('.top-bar .address')).toBeHidden()
  })

  test('the drawer is as wide as the folder pane on a desktop', async ({ page }) => {
    await login(page)
    await page.goto('./')
    await toggle(page).click()
    await expect(sidebarPane(page)).toBeVisible()
    const w = (await page.locator('.bm-split-pane__pane').first().boundingBox()).width
    expect(Math.round(w)).toBe(Math.min(await foldersWidth(page), Math.floor(PHONE.width * 0.85)))
  })

  test('pages use the whole width, and labels sit beside their fields', async ({ page }) => {
    await login(page)
    await page.goto('./compose')
    const to = page.locator('.compose-fields .bm-field').filter({ has: page.getByLabel('To', { exact: true }) })
    await expect(to).toBeVisible()
    const field = await to.boundingBox()
    expect(field.x, 'compose: left edge').toBeLessThanOrEqual(4)
    expect(field.x + field.width, 'compose: right edge').toBeGreaterThanOrEqual(PHONE.width - 4)
    for (const name of ['From', 'To', 'Cc', 'Bcc', 'Subject']) {
      const f = page.locator('.compose-fields .bm-field').filter({ has: page.locator('label', { hasText: new RegExp(`^${name}$`) }) }).first()
      await expectSameLine(page, f.locator('.bm-field__label'), f.locator('input').first(), `compose ${name}`)
    }

    await page.goto('./search')
    const q = page.locator('.search-form .bm-field').first()
    expect((await q.boundingBox()).x, 'search: left edge').toBeLessThanOrEqual(4)
    await expectSameLine(page, q.locator('.bm-field__label'), q.locator('input'), 'search for')
    const where = page.locator('.search-form__where .bm-field')
    await expectSameLine(page, where.locator('.bm-field__label'), where.locator('select'), 'search in')

    await page.goto('./options/general')
    const tz = page.locator('.options-body .bm-field').first()
    await expect(tz).toBeVisible()
    await expectSameLine(page, tz.locator('.bm-field__label'), tz.locator('select'), 'options time zone')
    expect((await page.locator('.options-page').boundingBox()).x).toBeLessThanOrEqual(1)
    expect((await page.locator('.options-top').boundingBox()).x, 'options: left edge').toBeLessThanOrEqual(4)
    await expectNoSidewaysScroll(page, 'options fields')
  })
})

test.describe('desktop', () => {
  test.use({ viewport: DESKTOP })

  test('no page scrolls sideways, at 100% and zoomed out', async ({ page }) => {
    await login(page)
    for (const p of PAGES) {
      await page.goto(p)
      await expectNoSidewaysScroll(page, `${p} at 1280 px`)
    }
    // Zoomed out to 50%: the same as a window twice as wide.
    await page.setViewportSize({ width: 2560, height: 1600 })
    for (const p of PAGES) {
      await page.goto(p)
      await expectNoSidewaysScroll(page, `${p} at 2560 px`)
    }
  })

  test('the pane separator is one filled 3 px bar with no gap beside it, also on hover', async ({ page }) => {
    await login(page)
    await page.goto('./')
    const sep = page.getByRole('separator', { name: 'Resize the folder pane' })
    const look = () => sep.evaluate(el => {
      const r = el.getBoundingClientRect()
      const prev = el.previousElementSibling.getBoundingClientRect()
      const next = el.nextElementSibling.getBoundingClientRect()
      return {
        width: r.width,
        gapLeft: r.left - prev.right,
        gapRight: next.left - r.right,
        bg: getComputedStyle(el).backgroundColor,
        before: getComputedStyle(el, '::before').content
      }
    })
    const rest = await look()
    expect(rest).toMatchObject({ width: 3, gapLeft: 0, gapRight: 0, before: 'none' })
    expect(rest.bg).not.toBe('rgba(0, 0, 0, 0)')
    await sep.hover()
    await expect.poll(async () => (await look()).bg).not.toBe(rest.bg)
    expect(await look()).toMatchObject({ width: 3, gapLeft: 0, gapRight: 0 })
  })

  test('the toggle hides and shows the sidebar, for the session only', async ({ page }) => {
    await login(page)
    await page.goto('./options/display')
    await expect(sidebarPane(page)).toBeVisible()
    await expect(page.locator('.two-pane .bm-split-pane__sep')).toBeVisible()
    const before = (await sidebarPane(page).boundingBox()).width

    await expectAfterBrand(page)
    await expectToggle(page, true)
    await toggle(page).click()
    await expect(sidebarPane(page)).toBeHidden()
    await expectToggle(page, false)
    await expect(page.locator('.two-pane .bm-split-pane__sep')).toBeHidden()
    const main = await page.locator('.two-pane .pane.main').boundingBox()
    expect(main.x).toBeLessThanOrEqual(1)

    // Remembered across pages and a reload in this tab.
    await page.goto('./compose')
    await expect(sidebarPane(page)).toBeHidden()
    await page.reload()
    await expect(sidebarPane(page)).toBeHidden()

    await toggle(page).click()
    await expect(sidebarPane(page)).toBeVisible()
    expect((await sidebarPane(page).boundingBox()).width).toBe(before)

    // A new browser session starts with the sidebar shown.
    await toggle(page).click()
    const fresh = await page.context().browser().newContext({ viewport: DESKTOP, baseURL: test.info().project.use.baseURL })
    const other = await fresh.newPage()
    await login(other)
    await other.goto('./options/display')
    await expect(sidebarPane(other)).toBeVisible()
    await fresh.close()
  })

  test('the folder pane has the saved width', async ({ page }) => {
    await login(page)
    await page.goto('./')
    await expect(sidebarPane(page)).toBeVisible()
    const w = (await page.locator('.bm-split-pane__pane').first().boundingBox()).width
    expect(Math.round(w)).toBe(await foldersWidth(page))
  })

  test('the page has a viewport meta tag', async ({ page }) => {
    await page.goto('./login')
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /width=device-width/)
  })
})

// The brand: the ghost icon and BooMail in Times New Roman at 1.3 times the
// bar's text, centred in the bar, which stays one button row tall. The
// login page shows the same brand in the same style.
for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]]) {
  test(`the brand is BooMail in Times New Roman, top bar and login page (${name})`, async ({ page, browser }) => {
    await page.setViewportSize(viewport)
    await login(page)
    await page.goto('./')
    const look = async root => page.locator(root).evaluate(el => {
      const n = el.querySelector('.core-brand__name')
      const s = getComputedStyle(n)
      const parent = parseFloat(getComputedStyle(n.parentElement).fontSize)
      const b = n.getBoundingClientRect()
      const icon = el.querySelector('.core-brand__icon')?.getBoundingClientRect()
      return {
        text: n.textContent.trim(), family: s.fontFamily, ratio: parseFloat(s.fontSize) / parent,
        mid: (b.top + b.bottom) / 2, iconMid: icon ? (icon.top + icon.bottom) / 2 : null
      }
    })
    const top = await look('.top-bar')
    expect(top.text).toBe('BooMail')
    expect(top.family).toMatch(/^"?Times New Roman"?, Times, serif$/)
    expect(top.ratio).toBeCloseTo(1.5, 2)
    expect(Math.abs(top.mid - top.iconMid)).toBeLessThan(2)
    const bar = await page.locator('.top-bar').boundingBox()
    const signOut = await page.locator('.top-bar .sign-out').boundingBox()
    expect(Math.abs(top.mid - (bar.y + bar.height / 2))).toBeLessThan(2)
    // One row of 32 px buttons and the bar's padding.
    if (name === 'desktop') expect(bar.height).toBeLessThanOrEqual(signOut.height + 8 + 0.5)
    await page.screenshot({ path: test.info().outputPath(`brand-top-${name}.png`), clip: { x: 0, y: 0, width: viewport.width, height: Math.ceil(bar.height) + 40 } })

    const ctx = await browser.newContext({ viewport, baseURL: test.info().project.use.baseURL })
    const fresh = await ctx.newPage()
    await fresh.goto('./login')
    const onLogin = await fresh.locator('.login .brand').evaluate(el => {
      const n = el.querySelector('.core-brand__name')
      const s = getComputedStyle(n)
      return { text: n.textContent.trim(), family: s.fontFamily, ratio: parseFloat(s.fontSize) / parseFloat(getComputedStyle(n.parentElement).fontSize), icon: !!el.querySelector('.core-brand__icon[data-icon="brand"]') }
    })
    expect(onLogin).toEqual({ text: 'BooMail', family: top.family, ratio: top.ratio, icon: true })
    await fresh.screenshot({ path: test.info().outputPath(`brand-login-${name}.png`) })
    await ctx.close()
  })
}
