// Filters page on the fake backend (and on real local servers): add, edit, reorder, remove and save
// rules, the empty-text check, the Options tab and the /filters redirect, and a script edited
// elsewhere opening read-only and being replaced after a confirm. Users come from test/fixtures/mail/config.json:
// ann has no Sieve script; jo's "boomail" script was written by hand.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { connect } from 'node:net'
import { test, expect } from '@playwright/test'
import { login as signIn } from './helpers.js'

const EDITOR = { email: process.env.BOOMAIL_E2E_FILTERS_USER || 'ann@example.com', password: process.env.BOOMAIL_E2E_FILTERS_PASSWORD || 'ann' }
// The hand-edited-script user. Local real servers use other passwords (tools/localmail env).
const HAND = { email: 'jo@example.com', password: process.env.BOOMAIL_E2E_HAND_PASSWORD || 'boo' }

const login = (page, { email, password }) => signIn(page, { user: email, password })

// Real servers keep state between runs, and the read-only test replaces
// jo's hand-written script. So on a real backend the test first puts
// the fixture script back over ManageSieve, as tools/localmail seeds it.
// The fakes start fresh on every run and need nothing.
const HAND_SCRIPT = new URL('../fixtures/mail/jo@example.com/_sieve/boomail.sieve', import.meta.url)

async function restoreHandScript({ email, password }) {
  if (process.env.BOOMAIL_BACKEND !== 'real') return
  const host = process.env.NUXT_MAIL_SIEVE_HOST || '127.0.0.1'
  const port = Number(process.env.NUXT_MAIL_SIEVE_PORT || 4190)
  const sock = connect({ host, port })
  let buf = ''
  const waiters = []
  const pump = () => {
    // A reply ends with a line that starts with OK, NO or BYE.
    const m = /(^|\r\n)((OK|NO|BYE)\b[^\r\n]*)\r\n/.exec(buf)
    if (m && waiters.length) {
      buf = buf.slice(m.index + m[0].length)
      waiters.shift()(m[2])
    }
  }
  sock.on('data', d => { buf += d.toString('utf8'); pump() })
  const reply = () => new Promise((resolve, reject) => {
    waiters.push(resolve)
    sock.once('error', reject)
    pump()
  })
  const cmd = async text => {
    sock.write(text)
    const r = await reply()
    if (!r.startsWith('OK')) throw new Error(`ManageSieve: ${String(text).split('\r\n')[0]}: ${r}`)
  }
  try {
    await reply() // greeting
    await cmd(`AUTHENTICATE "PLAIN" "${Buffer.from(`\0${email}\0${password}`).toString('base64')}"\r\n`)
    const script = Buffer.from(readFileSync(HAND_SCRIPT, 'utf8').replace(/\r?\n/g, '\r\n'))
    await cmd(Buffer.concat([Buffer.from(`PUTSCRIPT "boomail" {${script.length}+}\r\n`), script, Buffer.from('\r\n')]))
    await cmd('SETACTIVE "boomail"\r\n')
    await cmd('LOGOUT\r\n').catch(() => {})
  } finally {
    sock.destroy()
  }
}

const INTRO = 'Rules run in order when mail arrives'
async function openFilters(page) {
  await page.goto('options/filters')
  await expect(page.getByRole('tab', { name: 'Filters' })).toHaveAttribute('aria-selected', 'true')
}

const rules = page => page.locator('li.filter-rule:not(.is-new)')
const rule = (page, n) => rules(page).nth(n - 1)
const newRule = page => page.locator('li.filter-rule.is-new')

// Fills the Add rule row at the bottom and clicks Add rule.
async function addRule(page, { field, header, value, folder }) {
  const row = newRule(page)
  if (field) await row.getByLabel('New rule: Field').selectOption({ label: field })
  if (header) await row.getByLabel('New rule: Header name').fill(header)
  await row.getByLabel('New rule: Contains').fill(value)
  if (folder) await row.getByLabel('New rule: Move to folder').selectOption({ label: folder })
  await row.getByRole('button', { name: 'Add rule' }).click()
}

// The left edge of each column (field, text, folder, actions) of a row.
const columnsOf = row => row.locator(':scope > .cell').evaluateAll(cells => cells.map(c => Math.round(c.getBoundingClientRect().left)))
// BmSelect uses option indexes as values, so tests pick options by label.
// Folder labels are indented with two no-break spaces per level.

test.describe('filters', () => {
  test('add, edit, reorder, remove and save rules', async ({ page }) => {
    await login(page, EDITOR)
    // Start from no rules, so the test can run again on the same server.
    const reset = await page.request.put('api/filters', { headers: { 'x-boomail': '1' }, data: { rules: [] } })
    expect(reset.ok()).toBe(true)

    await openFilters(page)
    await expect(page.getByText(INTRO)).toBeVisible()
    await expect(rules(page)).toHaveCount(0)

    // The folder menu lists every subscribed folder (ann's "Old" is not subscribed).
    const menu = newRule(page).getByLabel('New rule: Move to folder')
    const labels = (await menu.locator('option').allTextContents()).map(s => s.trim())
    expect(labels).toEqual(expect.arrayContaining(['INBOX', 'Archive', 'Drafts', 'Sent', 'Trash']))
    expect(labels).not.toContain('Old')
    expect(labels[0]).toBe('INBOX')

    // Rule 1: Subject contains "[FSB]" -> Archive
    await addRule(page, { field: 'Subject', value: '[FSB]', folder: 'Archive' })
    await expect(rules(page)).toHaveCount(1)
    await expect(newRule(page).getByLabel('New rule: Contains')).toHaveValue('')

    // The Add rule row lines up with the rule above it.
    expect(await columnsOf(newRule(page))).toEqual(await columnsOf(rule(page, 1)))

    // A rule without text is not added.
    await newRule(page).getByRole('button', { name: 'Add rule' }).click()
    await expect(newRule(page).getByText('Enter the text to look for.')).toBeVisible()
    await expect(rules(page)).toHaveCount(1)

    // Rule 2: List-Id header contains "pcb" -> Sent
    await addRule(page, { field: 'Header', header: 'List-Id', value: 'pcb.example.org', folder: 'Sent' })
    // Rule 3, then remove it.
    await addRule(page, { value: 'remove me' })
    await expect(rules(page)).toHaveCount(3)
    await rule(page, 3).getByRole('button', { name: 'Remove rule' }).click()
    await expect(rules(page)).toHaveCount(2)

    // The header rule's row still lines up (its header name sits under the field).
    expect(await columnsOf(rule(page, 2))).toEqual(await columnsOf(rule(page, 1)))

    // Move the header rule to the top.
    await rule(page, 2).getByRole('button', { name: 'Move up' }).click()
    await expect(rule(page, 1).getByLabel('Rule 1: Contains')).toHaveValue('pcb.example.org')

    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Saved 2 rules.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()

    // The server has the rules in the new order.
    const saved = await (await page.request.get('api/filters')).json()
    expect(saved).toEqual({
      readOnly: false,
      script: null,
      rules: [
        { field: 'header', header: 'List-Id', value: 'pcb.example.org', folder: 'Sent' },
        { field: 'subject', value: '[FSB]', folder: 'Archive' }
      ]
    })

    // They are still there after a reload.
    await page.reload()
    await expect(rules(page)).toHaveCount(2)
    await expect(rule(page, 2).getByLabel('Rule 2: Contains')).toHaveValue('[FSB]')
    await expect(rule(page, 2).getByLabel('Rule 2: Move to folder').locator('option:checked')).toHaveText('Archive')

    // The header rule shows its header name, text and folder on one line.
    const header = rule(page, 1)
    await expect(header.getByLabel('Rule 1: Header name')).toHaveValue('List-Id')
    await expect(header.getByLabel('Rule 1: Contains')).toHaveValue('pcb.example.org')
    await expect(header.getByLabel('Rule 1: Move to folder').locator('option:checked')).toHaveText('Sent')
    const fieldBox = await header.getByLabel('Rule 1: Field').boundingBox()
    const nameBox = await header.getByLabel('Rule 1: Header name').boundingBox()
    expect(Math.abs(nameBox.y - fieldBox.y)).toBeLessThan(8)
    expect(nameBox.x).toBeGreaterThan(fieldBox.x + fieldBox.width - 1)

    // No lines between rows; every second row has another background.
    const looks = await rules(page).evaluateAll(rows => rows.map(r => {
      const s = getComputedStyle(r)
      return { top: s.borderTopWidth, bottom: s.borderBottomWidth, bg: s.backgroundColor }
    }))
    for (const l of looks) expect([l.top, l.bottom]).toEqual(['0px', '0px'])
    expect(looks[0].bg).not.toBe(looks[1].bg)

    // Save sits in the options action bar at the top right and covers no row.
    const save = page.locator('#bm-options-actions').getByRole('button', { name: 'Save' })
    await expect(save).toBeVisible()
    const saveBox = await save.boundingBox()
    const bar = await page.locator('.options-head').boundingBox()
    expect(saveBox.x + saveBox.width).toBeGreaterThan(bar.x + bar.width - 40)
    for (const box of await rules(page).evaluateAll(rows => rows.map(r => r.getBoundingClientRect().toJSON()))) {
      const overlap = saveBox.x < box.right && saveBox.x + saveBox.width > box.left && saveBox.y < box.bottom && saveBox.y + saveBox.height > box.top
      expect(overlap).toBe(false)
    }
  })

  test('Filters is a tab in Options, and /filters goes there', async ({ page }) => {
    await login(page, EDITOR)
    await page.goto('filters')
    await expect(page).toHaveURL(/\/options\/filters$/)
    await expect(page.getByRole('tab', { name: 'Filters' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(INTRO)).toBeVisible()
    // No top-bar item any more.
    await expect(page.getByRole('link', { name: 'Filters', exact: true })).toHaveCount(0)
  })

  test('a script edited elsewhere opens read-only', async ({ page }) => {
    await restoreHandScript(HAND)
    await login(page, HAND)
    await openFilters(page)
    await expect(page.getByText('Your filters were changed in another program')).toBeVisible()
    const script = page.getByLabel('Sieve script')
    await expect(script).toHaveValue(/fileinto :create "Lists\.FSB"/)
    await expect(script).not.toBeEditable()
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add rule' })).toHaveCount(0)
    await expect(newRule(page)).toHaveCount(0)

    // The server refuses to overwrite it too.
    const res = await page.request.put('api/filters', { headers: { 'x-boomail': '1' }, data: { rules: [] } })
    expect(res.status()).toBe(409)
    expect((await res.json()).error.code).toBe('SIEVE_READONLY')

    // Keep the old script: the confirm can be backed out of.
    await page.getByRole('button', { name: 'Replace with BooMail rules' }).click()
    let dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('overwrites your old script')
    await dialog.getByRole('button', { name: 'Keep the old script' }).click()
    await expect(dialog).toBeHidden()
    await expect(script).toBeVisible()

    // Replace it.
    await page.getByRole('button', { name: 'Replace with BooMail rules' }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Replace with BooMail rules' }).click()
    await expect(page.getByText('You are replacing your old script.')).toBeVisible()
    await expect(rules(page)).toHaveCount(0)
    await addRule(page, { field: 'To or Cc', value: 'fsb@fsb.example', folder: '\u00a0\u00a0FSB' })
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Saved 1 rule.')).toBeVisible()

    // boomail's script is now active and editable.
    const saved = await (await page.request.get('api/filters')).json()
    expect(saved).toEqual({ readOnly: false, script: null, rules: [{ field: 'tocc', value: 'fsb@fsb.example', folder: 'Lists.FSB' }] })
    await page.reload()
    await expect(rules(page)).toHaveCount(1)
    await expect(page.getByText('Your filters were changed in another program')).toHaveCount(0)
  })

  test('on a phone each rule is a card that fits the screen', async ({ page }, testInfo) => {
    await login(page, EDITOR)
    const three = [
      { field: 'header', header: 'List-Id', value: 'pcb.example.org', folder: 'Archive' },
      { field: 'subject', value: 'a rather long subject text to look for', folder: 'Sent' },
      { field: 'from', value: 'someone@example.org', folder: 'Archive' }
    ]
    expect((await page.request.put('api/filters', { headers: { 'x-boomail': '1' }, data: { rules: three } })).ok()).toBe(true)
    // BOOMAIL_E2E_SHOTS=dir keeps the screenshots somewhere else than the test's output folder.
    const shot = name => path.join(process.env.BOOMAIL_E2E_SHOTS || testInfo.outputPath(), `filters-${name}-${process.env.BOOMAIL_E2E_THEME || 'light'}.png`)

    await page.setViewportSize({ width: 1280, height: 800 })
    await openFilters(page)
    await expect(rules(page)).toHaveCount(3)
    // Desktop keeps the table: the header row and the words only there.
    await expect(page.locator('.filter-editor li.head')).toBeVisible()
    await expect(rule(page, 1).locator('.word').first()).toBeHidden()
    await page.screenshot({ path: shot('desktop') })

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.filter-editor li.head')).toBeHidden()
    await expect(rule(page, 1).locator('.word', { hasText: 'contains' })).toBeVisible()

    // Nothing scrolls sideways: not the page, the section or the rule list.
    const overflow = await page.evaluate(() => ['html', '.options-body', '.filter-editor', '.filter-editor .table', '.filter-editor .rules']
      .map(sel => document.querySelector(sel))
      .map(el => el.scrollWidth - el.clientWidth))
    for (const o of overflow) expect(o).toBeLessThanOrEqual(0)

    // Every control of every row, the Add rule row too, is inside the section and the screen.
    const body = await page.locator('.options-body').boundingBox()
    const rows = page.locator('li.filter-rule')
    await expect(rows).toHaveCount(4)
    for (let i = 0; i < 4; i++) {
      const controls = rows.nth(i).locator('input, select, button')
      const n = await controls.count()
      expect(n).toBeGreaterThanOrEqual(i === 3 ? 4 : 6)
      for (let j = 0; j < n; j++) {
        const b = await controls.nth(j).boundingBox()
        expect(b.width).toBeGreaterThan(20)
        expect(b.x).toBeGreaterThanOrEqual(body.x - 1)
        expect(b.x + b.width).toBeLessThanOrEqual(Math.min(body.x + body.width, 390) + 1)
      }
    }
    // The row buttons are icon-only, with tooltips, to the right of the folder.
    const r1 = rule(page, 1)
    const folder = await r1.getByLabel('Rule 1: Move to folder').boundingBox()
    for (const name of ['Move up', 'Move down', 'Remove rule']) {
      const btn = r1.getByRole('button', { name })
      await expect(btn).toHaveAttribute('title', name)
      await expect(btn).toHaveText('')
      expect((await btn.boundingBox()).x).toBeGreaterThan(folder.x + folder.width - 1)
    }

    // Zebra rows, no lines between them.
    const looks = await rules(page).evaluateAll(rs => rs.map(r => {
      const s = getComputedStyle(r)
      return { top: s.borderTopWidth, bottom: s.borderBottomWidth, bg: s.backgroundColor }
    }))
    for (const l of looks) expect([l.top, l.bottom]).toEqual(['0px', '0px'])
    expect(looks[0].bg).not.toBe(looks[1].bg)
    expect(looks[2].bg).toBe(looks[0].bg)

    // Save stays in the action bar at the top right, on screen.
    await rule(page, 3).getByLabel('Rule 3: Contains').fill('someone@example.net')
    const save = page.locator('#bm-options-actions').getByRole('button', { name: 'Save' })
    await expect(save).toBeInViewport({ ratio: 1 })
    const saveBox = await save.boundingBox()
    expect(saveBox.x + saveBox.width).toBeGreaterThan(390 - 40)
    expect(saveBox.y).toBeLessThan(160)
    await page.screenshot({ path: shot('phone') })
    await page.screenshot({ path: shot('phone-full'), fullPage: true })
  })

  test('a new rule goes at the end', async ({ page }) => {
    await login(page, EDITOR)
    const first = [{ field: 'from', value: 'first@example.org', folder: 'Archive' }]
    expect((await page.request.put('api/filters', { headers: { 'x-boomail': '1' }, data: { rules: first } })).ok()).toBe(true)
    await openFilters(page)
    await addRule(page, { value: 'second@example.org' })
    await expect(rules(page)).toHaveCount(2)
    await expect(rule(page, 1).getByLabel('Rule 1: Contains')).toHaveValue('first@example.org')
    await expect(rule(page, 2).getByLabel('Rule 2: Contains')).toHaveValue('second@example.org')
  })
})
