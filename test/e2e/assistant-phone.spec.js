// The assistant on a phone (plan #ai-ui Pane): under 700 px the pane starts
// closed; the top bar toggle opens it as a bottom sheet in portrait and a
// right drawer in landscape, over the page, and closes it again. A chat
// works in the sheet, and turning the phone keeps it open.
// "Under 700 px" is the window width (core's NARROW_QUERY), so a 390x844
// phone turned to 844x390 gets the side pane; the drawer is checked on a
// 667x375 phone in landscape.
import { test, expect } from '@playwright/test'
import { onlyOnFakes, startAi, pane, toggle, items, ask, idle } from './assistant-helpers.js'

onlyOnFakes()

const aside = page => page.locator('aside.core-aside')

const start = page => startAi(page, './', { open: false })

test.describe('portrait 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the toggle opens a bottom sheet where a chat works, and closes it', async ({ page }) => {
    await start(page)
    await expect(aside(page)).toHaveClass(/core-aside--closed/)
    await expect(pane(page)).toBeHidden()
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')

    await toggle(page).click()
    await expect(aside(page)).toHaveClass(/core-aside--sheet/)
    await expect(pane(page)).toBeVisible()
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true')
    // A sheet at the bottom, as wide as the window, over the page.
    const box = await aside(page).boundingBox()
    expect(box.width).toBeGreaterThan(380)
    expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(840)
    expect(box.y).toBeGreaterThan(40)
    // Nothing wider than the window.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

    await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
    await idle(page)
    await expect(items(page, 'answer')).toContainText('80.00 EUR')
    const answer = await items(page, 'answer').boundingBox()
    expect(answer.x + answer.width).toBeLessThanOrEqual(390)

    await toggle(page).click()
    await expect(aside(page)).toHaveClass(/core-aside--closed/)
    await expect(pane(page)).toBeHidden()
  })
})

test.describe('landscape 667x375', () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true })

  test('the toggle opens a right drawer over the page and closes it', async ({ page }) => {
    await start(page)
    await expect(aside(page)).toHaveClass(/core-aside--closed/)
    await expect(pane(page)).toBeHidden()
    await toggle(page).click()
    await expect(aside(page)).toHaveClass(/core-aside--drawer/)
    await expect(pane(page)).toBeVisible()
    const box = await aside(page).boundingBox()
    expect(Math.round(box.x + box.width)).toBeGreaterThanOrEqual(666)
    expect(box.width).toBeLessThanOrEqual(Math.ceil(667 * 0.85))
    expect(box.y).toBeGreaterThan(20)
    await expect(pane(page).locator('[data-control="input"] textarea')).toBeVisible()

    // Turning the phone keeps the pane open; it becomes the sheet and back.
    await page.setViewportSize({ width: 375, height: 667 })
    await expect(aside(page)).toHaveClass(/core-aside--sheet/)
    await expect(pane(page)).toBeVisible()
    await page.setViewportSize({ width: 667, height: 375 })
    await expect(aside(page)).toHaveClass(/core-aside--drawer/)

    await toggle(page).click()
    await expect(aside(page)).toHaveClass(/core-aside--closed/)
    await expect(pane(page)).toBeHidden()
  })
})
