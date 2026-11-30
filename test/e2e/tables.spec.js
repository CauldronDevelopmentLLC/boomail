// The kit table look (BmTable) is the same on the Folders table and the
// Filters table: header background, cell padding, zebra colours and no
// rounded corners. Filters turn the lines between rows off. Runs in the
// theme of BOOMAIL_E2E_THEME and keeps desktop and phone screenshots.
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const ANN = { user: 'ann@example.com', password: process.env.BOOMAIL_E2E_FILTERS_PASSWORD || 'ann' }
const RULES = [
  { field: 'from', value: 'news@example.org', folder: 'Sent' },
  { field: 'subject', value: 'weekly report', folder: 'Archive' },
  { field: 'to', value: 'list@example.net', folder: 'Sent' },
  { field: 'from', value: 'someone@example.org', folder: 'Archive' }
]

// The computed look of each named element, read in the page.
const looks = (page, sels) => page.evaluate(sels => Object.fromEntries(Object.entries(sels).map(([k, [sel, n]]) => {
  const s = getComputedStyle(document.querySelectorAll(sel)[n || 0])
  return [k, {
    bg: s.backgroundColor, color: s.color, weight: s.fontWeight, radius: s.borderRadius,
    pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].join(' '), bottom: s.borderBottomWidth
  }]
})), sels)

test('folders and filters share the kit table look', async ({ page }, testInfo) => {
  await login(page, ANN)
  const put = await page.request.put('api/filters', { headers: { 'x-boomail': '1' }, data: { rules: RULES } })
  expect(put.ok()).toBe(true)
  const theme = process.env.BOOMAIL_E2E_THEME || 'light'
  const shot = name => path.join(process.env.BOOMAIL_E2E_SHOTS || testInfo.outputPath(), `tables-${name}-${theme}.png`)
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.goto('options/folders')
  const folders = page.locator('.bm-table table')
  await expect(folders.locator('tbody tr').nth(3)).toBeVisible()
  const F = await looks(page, {
    head: ['.bm-table thead th'], cell: ['.bm-table tbody td'], wrap: ['.bm-table'], table: ['.bm-table table'],
    odd: ['.bm-table tbody tr', 0], even: ['.bm-table tbody tr', 1]
  })
  await page.screenshot({ path: shot('folders-desktop') })

  await page.goto('options/filters')
  const rules = page.locator('li.filter-rule:not(.is-new)')
  await expect(rules).toHaveCount(RULES.length)
  await page.screenshot({ path: shot('filters-desktop') })
  const R = await looks(page, {
    head: ['.filter-editor .bm-table__head'], cell: ['li.filter-rule .bm-table__cell'], wrap: ['.filter-editor .bm-table'],
    odd: ['li.filter-rule:not(.is-new)', 0], even: ['li.filter-rule:not(.is-new)', 1], third: ['li.filter-rule:not(.is-new)', 2]
  })
  // One header look.
  expect(R.head.bg).toBe(F.head.bg)
  expect(R.head.color).toBe(F.head.color)
  expect(R.head.weight).toBe(F.head.weight)
  expect(F.head.bg).not.toBe('rgba(0, 0, 0, 0)')
  // One cell padding, header and body.
  expect(R.cell.pad).toBe(F.cell.pad)
  expect(R.cell.pad).toBe(F.head.pad)
  // One zebra: odd rows plain, even rows the alt row colour.
  expect(R.odd.bg).toBe(F.odd.bg)
  expect(R.even.bg).toBe(F.even.bg)
  expect(R.third.bg).toBe(R.odd.bg)
  expect(F.even.bg).not.toBe(F.odd.bg)
  // No rounded corners anywhere.
  for (const s of [F.wrap, F.table, F.head, F.odd, R.wrap, R.head, R.odd, R.even]) expect(s.radius).toBe('0px')
  // Folders draw a line under each row; filters do not.
  expect(F.cell.bottom).toBe('1px')
  expect(R.odd.bottom).toBe('0px')
  expect(R.head.bottom).toBe('0px')

  // Phones: filters become cards, still zebra and square.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.filter-editor li.head')).toBeHidden()
  const phone = await rules.evaluateAll(rs => rs.map(x => ({ bg: getComputedStyle(x).backgroundColor, radius: getComputedStyle(x).borderRadius })))
  expect(phone[1].bg).toBe(R.even.bg)
  expect(phone[0].bg).toBe(R.odd.bg)
  for (const p of phone) expect(p.radius).toBe('0px')
  await page.screenshot({ path: shot('filters-phone'), fullPage: true })

  await page.goto('options/folders')
  await expect(folders.locator('tbody tr').nth(3)).toBeVisible()
  await page.screenshot({ path: shot('folders-phone'), fullPage: true })
})

test('the message list columns list has the same table look', async ({ page }, testInfo) => {
  await login(page, ANN)
  const theme = process.env.BOOMAIL_E2E_THEME || 'light'
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('options/display')
  const rows = page.locator('.column-list li')
  await expect(rows.nth(2)).toBeVisible()
  const L = await looks(page, { wrap: ['.options-display .bm-table'], odd: ['.column-list li', 0], even: ['.column-list li', 1], third: ['.column-list li', 2] })
  await page.goto('options/folders')
  await expect(page.locator('.bm-table tbody tr').nth(3)).toBeVisible()
  const F = await looks(page, { odd: ['.bm-table tbody tr', 0], even: ['.bm-table tbody tr', 1], cell: ['.bm-table tbody td'] })
  expect(L.even.bg).toBe(F.even.bg)
  expect(L.odd.bg).toBe(F.odd.bg)
  expect(L.third.bg).toBe(L.odd.bg)
  expect(L.odd.pad).toBe(F.cell.pad)
  expect(L.odd.bottom).toBe('1px')
  for (const s of [L.wrap, L.odd]) expect(s.radius).toBe('0px')
  await page.goto('options/display')
  await expect(rows.nth(2)).toBeVisible()
  await rows.nth(0).scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(process.env.BOOMAIL_E2E_SHOTS || testInfo.outputPath(), `tables-columns-desktop-${theme}.png`), fullPage: true })
})

test('the Compose address list is a kit table, not a stack of buttons', async ({ page }, testInfo) => {
  await login(page, ANN)
  const theme = process.env.BOOMAIL_E2E_THEME || 'light'
  const shot = name => path.join(process.env.BOOMAIL_E2E_SHOTS || testInfo.outputPath(), `tables-${name}-${theme}.png`)
  const doc = await (await page.request.get('api/prefs')).json()
  doc.identities = {
    addresses: [
      { email: 'ann@example.com', name: 'Ann', signature: '', replyTo: '', default: false },
      { email: 'ann.with.a.rather.long.address.for.the.ellipsis@example.com', name: 'Ann', signature: '', replyTo: '', default: true },
      { email: 'team@example.com', name: 'Team', signature: '', replyTo: '', default: false }
    ]
  }
  const put = await page.request.put('api/prefs', { headers: { 'x-boomail': '1' }, data: doc })
  expect(put.ok()).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('options/folders')
  await expect(page.locator('.bm-table tbody tr').nth(3)).toBeVisible()
  const F = await looks(page, { odd: ['.bm-table tbody tr', 0], even: ['.bm-table tbody tr', 1] })

  await page.goto('options/compose')
  const rows = page.locator('.options-compose li.address')
  await expect(rows).toHaveCount(3)
  const A = await looks(page, { wrap: ['.options-compose .bm-table'], odd: ['li.address', 0], even: ['li.address', 1], third: ['li.address', 2] })
  // Zebra like the other tables, a line under each row, square corners.
  expect(A.odd.bg).toBe(F.odd.bg)
  expect(A.even.bg).toBe(F.even.bg)
  expect(A.third.bg).toBe(A.odd.bg)
  for (const s of [A.wrap, A.odd, A.even]) expect(s.radius).toBe('0px')
  expect(A.odd.bottom).toBe('1px')
  // No box around a row: no top or right border, and no gap between rows.
  const boxes = await rows.evaluateAll(rs => rs.map(r => {
    const s = getComputedStyle(r)
    const b = r.getBoundingClientRect()
    return { top: s.borderTopWidth, right: s.borderRightWidth, y: b.top, bottom: b.bottom, h: b.height }
  }))
  for (const b of boxes) expect([b.top, b.right]).toEqual(['0px', '0px'])
  expect(Math.abs(boxes[1].y - boxes[0].bottom)).toBeLessThan(0.5)
  // The default row: the badge and an accent bar on the left.
  const def = rows.nth(1)
  await expect(def).toHaveClass(/default/)
  await expect(def.locator('.badge')).toBeVisible()
  expect(await def.evaluate(r => getComputedStyle(r).borderLeftWidth)).toBe('3px')
  await page.screenshot({ path: shot('compose-desktop') })

  // Phones: still one line per address, the long one cut with an ellipsis.
  await page.setViewportSize({ width: 390, height: 844 })
  const measure = () => rows.evaluateAll(rs => rs.map(r => {
    const e = r.querySelector('.email')
    const btn = r.querySelector('.row-actions').getBoundingClientRect()
    const em = e.getBoundingClientRect()
    return { h: r.getBoundingClientRect().height, sameLine: Math.abs((btn.top + btn.bottom) / 2 - (em.top + em.bottom) / 2) < 4, cut: e.scrollWidth > e.clientWidth }
  }))
  // The layout settles after the resize.
  await expect.poll(async () => (await measure()).every(p => p.sameLine)).toBe(true)
  const phone = await measure()
  expect(phone[1].h).toBeLessThan(phone[0].h + 1)
  expect(phone[1].cut).toBe(true)
  await page.screenshot({ path: shot('compose-phone'), fullPage: true })
})
