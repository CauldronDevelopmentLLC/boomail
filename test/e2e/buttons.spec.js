// Every button has the one kit look (track B1): on the list, the reader and
// an options page, every kit button and tab has the same border, radius,
// font and rest background, md ones the same height, and a hover sample
// highlights the same way. Pressed toggles, the active nav item and the
// selected tab share the pressed look. On a phone, buttons inside
// bm-compact-on-phone show their icon only and are square. Runs in any
// theme (BOOMAIL_E2E_THEME=dark|dompie).

import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const USER = process.env.BOOMAIL_E2E_READER_USER || 'jo@example.com'
const PASSWORD = process.env.BOOMAIL_E2E_READER_PASSWORD || 'boo'
const HTML_SUBJECT = 'This week: tiny servers and big batteries'

// Tabs are not buttons (the user's call): they keep the tab look.
const BUTTONS = '.bm-button'

// Computed look of every visible kit button and tab, at rest (no hover, no
// focus).
async function looks(page) {
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.activeElement?.blur?.())
  return page.locator(BUTTONS).evaluateAll(els => els.filter(el => el.getBoundingClientRect().width > 0).map(el => {
    const cs = getComputedStyle(el)
    return {
      html: el.outerHTML.slice(0, 90),
      title: el.getAttribute('title') || '',
      sm: el.classList.contains('bm-button--sm'),
      pressed: el.classList.contains('bm-button--pressed') || el.getAttribute('aria-selected') === 'true',
      disabled: el.disabled === true,
      look: {
        border: `${cs.borderTopWidth} ${cs.borderTopStyle}`,
        radius: cs.borderTopLeftRadius,
        font: `${cs.fontSize} ${cs.fontWeight} ${cs.fontFamily}`
      },
      height: el.getBoundingClientRect().height,
      background: cs.backgroundColor,
      borderColor: cs.borderTopColor,
      color: cs.color
    }
  }))
}

const distinct = (list, f) => [...new Set(list.map(f))]

function expectOneLook(list, where) {
  expect(list.length, `${where}: buttons`).toBeGreaterThan(2)
  expect(list.filter(b => !b.title).map(b => b.html), `${where}: every button has a tooltip`).toEqual([])
  expect(distinct(list, b => JSON.stringify(b.look)), `${where}: border, radius, font`).toHaveLength(1)
  expect(distinct(list.filter(b => !b.sm), b => b.height), `${where}: md height`).toEqual([32])
  const rest = list.filter(b => !b.pressed && !b.disabled)
  expect(distinct(rest, b => `${b.background} ${b.borderColor} ${b.color}`), `${where}: rest colors`).toHaveLength(1)
  const pressed = list.filter(b => b.pressed && !b.disabled)
  expect(distinct(pressed, b => `${b.background} ${b.borderColor}`).length, `${where}: pressed colors`).toBeLessThanOrEqual(1)
  if (pressed.length) expect(pressed[0].background, `${where}: pressed differs from rest`).not.toBe(rest[0].background)
}

// Hovers up to n enabled, unpressed buttons and returns their backgrounds.
async function hoverSample(page, n = 4) {
  const all = page.locator(`:is(${BUTTONS}):not(:disabled):not(.bm-button--pressed):not([aria-selected="true"])`)
  const out = []
  const count = await all.count()
  for (let i = 0; i < count && out.length < n; i++) {
    const el = all.nth(i)
    if (!(await el.isVisible())) continue
    await el.hover()
    out.push(await el.evaluate(e => getComputedStyle(e).backgroundColor))
  }
  return out
}

async function openReader(page) {
  const res = await page.request.get('api/messages?folder=INBOX&size=500&sort=arrival&dir=asc')
  const m = (await res.json()).messages.find(x => x.subject === HTML_SUBJECT)
  expect(m).toBeTruthy()
  await page.goto(`./message?folder=INBOX&uid=${m.uid}`)
  await expect(page.locator('.reader-pane .subject')).toHaveText(HTML_SUBJECT)
}

test.describe('one button look', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await login(page, { user: USER, password: PASSWORD })
  })

  test('list page', async ({ page }) => {
    await page.goto('./?folder=INBOX')
    await expect(page.locator('.message-list .row').first()).toBeVisible()
    const list = await looks(page)
    expectOneLook(list, 'list')
    const hovers = await hoverSample(page)
    expect(distinct(hovers, h => h), 'list hover').toHaveLength(1)
    expect(hovers[0]).not.toBe(list.find(b => !b.pressed && !b.disabled).background)
  })

  test('reader page', async ({ page }) => {
    await openReader(page)
    const list = await looks(page)
    expectOneLook(list, 'reader')
    const hovers = await hoverSample(page, 6)
    expect(distinct(hovers, h => h), 'reader hover').toHaveLength(1)
  })

  test('options page and the top bar nav', async ({ page }) => {
    await page.goto('./options/display')
    await expect(page.getByRole('tabpanel')).toBeVisible()
    expectOneLook(await looks(page), 'options')
    // Compose and Options are kit link buttons; Options is pressed here.
    const compose = page.locator('.top-bar a.bm-button[data-nav="compose"]')
    const options = page.locator('.top-bar a.bm-button[data-nav="options"]')
    await expect(compose).toHaveAttribute('href', /\/compose$/)
    await expect(options).toHaveClass(/bm-button--pressed/)
    await expect(compose).not.toHaveClass(/bm-button--pressed/)
    await compose.click()
    await expect(page).toHaveURL(/\/compose/)
  })
})

test.describe('phone: icons only inside bm-compact-on-phone', () => {
  test('top bar and reader buttons are square icons with their names kept', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await login(page, { user: USER, password: PASSWORD })
    await openReader(page)
    const boxes = await page.locator('.bm-compact-on-phone').evaluateAll(roots => roots.flatMap(root =>
      [...root.querySelectorAll('.bm-button, .bm-tabs__tab--icon')].filter(el => el.getBoundingClientRect().width > 0).map(el => {
        const r = el.getBoundingClientRect()
        const label = el.querySelector('.bm-button__label, .bm-tabs__label')
        return {
          html: el.outerHTML.slice(0, 80),
          // Buttons are squares; tabs keep the tab look, icon only.
          square: !el.classList.contains('bm-button') || Math.abs(r.width - r.height) < 0.5,
          labelShown: label ? label.getBoundingClientRect().width > 1 : false,
          name: (el.getAttribute('aria-label') || label?.textContent || '').trim(),
          title: el.getAttribute('title') || ''
        }
      })))
    expect(boxes.length).toBeGreaterThan(5)
    expect(boxes.filter(b => !b.square || b.labelShown).map(b => b.html)).toEqual([])
    expect(boxes.filter(b => !b.name || !b.title).map(b => b.html)).toEqual([])
    // The page does not scroll sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
})
