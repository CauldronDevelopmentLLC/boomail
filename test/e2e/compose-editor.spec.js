// Compose editor on the fake backend (track W1): From list with a wildcard
// entry, reply From matching, the automatic signature, and the options row.
// Each address has its own name and signature, so a From change swaps the
// signature; Add signature puts it back. Send, drafts and attachments are in
// compose-send.spec.js.
//
// Login: the fake jo user, who owns joe@example.com and
// *@jo.example.com. The test sets the identities and signature prefs and
// puts the old prefs back at the end.

import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const USER = process.env.BOOMAIL_E2E_COMPOSE_USER || 'jo@example.com'
const PASSWORD = process.env.BOOMAIL_E2E_COMPOSE_PASSWORD || 'boo'
const H = { 'X-Boomail': '1' }

// The "-- " line is part of the signature text (there is no separate option).
const SIG = '-- \nJo Example\nExample Labs LLC'
const JOE_SIG = '-- \nJoe\nWorkshop'
const QUOTES_SIG = '-- \nJo Example\nQuotes desk'
const IDENTITIES = {
  addresses: [
    { email: 'jo@example.com', name: 'Jo Example', signature: SIG, replyTo: '', default: true },
    { email: 'joe@example.com', name: 'Joe', signature: JOE_SIG, replyTo: '', default: false },
    { email: '*@jo.example.com', name: 'Jo Quotes', signature: QUOTES_SIG, replyTo: '', default: false }
  ]
}

let saved

async function putPrefs(page, doc) {
  const res = await page.request.put('api/prefs', { headers: H, data: doc })
  expect(res.ok(), `prefs: ${res.status()}`).toBe(true)
}

async function findUid(page, subject) {
  const res = await page.request.get('api/messages?folder=INBOX&size=500')
  expect(res.ok()).toBe(true)
  const { messages } = await res.json()
  const m = messages.find(x => x.subject === subject)
  expect(m, `fixture "${subject}"`).toBeTruthy()
  return m.uid
}

const body = page => page.getByRole('textbox', { name: 'Message' })
const from = page => page.getByRole('combobox', { name: 'From' })
// On a wildcard entry the From input holds only the name part; the kit shows
// "@domain" next to it.
const fromSuffix = page => page.locator('.bm-combobox__suffix')
// A wildcard input is for typing, so the list opens with the toggle button.
async function pickFrom(page, name) {
  await page.getByRole('button', { name: 'Show addresses' }).click()
  await page.getByRole('option', { name }).first().click()
}

test.describe('compose editor', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, { user: USER, password: PASSWORD })
    const res = await page.request.get('api/prefs')
    saved = await res.json()
    await putPrefs(page, {
      ...saved,
      identities: IDENTITIES,
      signature: { enabled: true, sigFirst: false },
      compose: { ...saved.compose, citationStyle: 'author_said' }
    })
  })

  test.afterEach(async ({ page }) => {
    if (saved) await putPrefs(page, saved)
  })

  // The draft status ("Saving…", "Saved 2:14 PM") sits in the
  // button row; it must not rewrap the row and move the message box.
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    test(`autosave does not move the message box (${size.width} px)`, async ({ page }) => {
      await page.setViewportSize(size)
      await page.clock.install()
      await page.goto('compose')
      await expect(page.getByRole('heading', { name: 'New message' })).toBeVisible()
      await page.getByRole('textbox', { name: 'Subject' }).fill('Autosave layout')
      await body(page).click()
      await page.keyboard.type('Some text. ')
      const before = await body(page).boundingBox()
      await page.clock.runFor(31000)
      await expect(page.locator('.send-bar .status')).toHaveText(/^Saved /)
      const after = await body(page).boundingBox()
      expect(after.y).toBe(before.y)
      expect(after.height).toBe(before.height)
    })
  }

  test('a new message gets the default From and the signature', async ({ page }) => {
    await page.goto('compose')
    await expect(page.getByRole('heading', { name: 'New message' })).toBeVisible()
    await expect(from(page)).toHaveValue(/jo@example\.com/)
    await expect(body(page)).toHaveValue('\n\n-- \nJo Example\nExample Labs LLC')
    await expect(page.getByRole('textbox', { name: 'To' })).toHaveAttribute('autocomplete', 'email')
  })

  test('a mailing-list link fills To, Subject and the body above the signature', async ({ page }) => {
    await page.goto('compose?mode=new&to=list%40example.org&subject=subscribe&body=Please%20add%20me.')
    await expect(page.getByRole('textbox', { name: 'To' })).toHaveValue('list@example.org', { timeout: 30000 })
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue('subscribe')
    await expect(body(page)).toHaveValue('Please add me.\n\n-- \nJo Example\nExample Labs LLC')
  })

  test('a reply comes from the wildcard address the mail was sent to', async ({ page }) => {
    const uid = await findUid(page, 'Your quote #5521')
    await page.goto(`compose?mode=reply&folder=INBOX&uid=${uid}`)
    await expect(page.getByRole('heading', { name: 'Reply' })).toBeVisible()
    await expect(from(page)).toHaveValue('quotes')
    await expect(fromSuffix(page)).toHaveText('@jo.example.com')
    await expect(page.getByRole('textbox', { name: 'To' })).toHaveValue(/sales@acme\.example/)
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue('Re: Your quote #5521')
    const text = await body(page).inputValue()
    expect(text).toContain('Acme Quotes said:\n> Thanks for asking.')
    // That address's own signature.
    expect(text.endsWith('\n\n' + QUOTES_SIG)).toBe(true)
  })

  test('Reply to List sends the reply to the list address only', async ({ page }) => {
    const uid = await findUid(page, 'Your quote #5521')
    await page.goto(`compose?mode=reply&folder=INBOX&uid=${uid}&to=list%40lists.example.org`)
    await expect(page.getByRole('textbox', { name: 'To', exact: true })).toHaveValue('list@lists.example.org', { timeout: 30000 })
    await expect(page.getByRole('textbox', { name: 'Subject', exact: true })).toHaveValue(/^Re: /)
    await expect(from(page)).toHaveValue('quotes')
    await expect(body(page)).toHaveValue(/> Thanks for asking\./)
  })

  test('Reply in the reader opens compose with the reply From', async ({ page }) => {
    const uid = await findUid(page, 'Your quote #5521')
    await page.goto(`./?folder=INBOX&uid=${uid}`)
    const reply = page.getByRole('toolbar').getByRole('button', { name: 'Reply', exact: true })
    await expect(reply).toBeVisible()
    for (const name of ['Reply all', 'Forward', 'Forward as attachment']) {
      await expect(page.getByRole('toolbar').getByRole('button', { name, exact: true })).toBeVisible()
    }
    await reply.click()
    await expect(page).toHaveURL(new RegExp(`compose\\?mode=reply&folder=INBOX&uid=${uid}$`))
    await expect(page.getByRole('heading', { name: 'Reply' })).toBeVisible()
    await expect(from(page)).toHaveValue('quotes')
    await expect(fromSuffix(page)).toHaveText('@jo.example.com')
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue('Re: Your quote #5521')
  })

  test('changing From keeps typed text and swaps in that address\'s signature', async ({ page }) => {
    const uid = await findUid(page, 'Your quote #5521')
    await page.goto(`compose?mode=reply&folder=INBOX&uid=${uid}`)
    await expect(from(page)).toHaveValue('quotes')
    await body(page).click()
    await body(page).press('Control+Home')
    await body(page).pressSequentially('Ten mounts next week works.')
    await pickFrom(page, /joe@example\.com/)
    await expect(from(page)).toHaveValue('joe@example.com')
    const text = await body(page).inputValue()
    expect(text.startsWith('Ten mounts next week works.')).toBe(true)
    expect(text.endsWith('\n\n' + JOE_SIG)).toBe(true)
    expect(text).not.toContain('Quotes desk')
  })

  test('an edited signature stays when From changes, and the page says so', async ({ page }) => {
    await page.goto('compose')
    await expect(body(page)).toHaveValue(/Example Labs LLC$/)
    await body(page).press('Control+End')
    await body(page).pressSequentially(' (mobile)')
    await pickFrom(page, /joe@example\.com/)
    await expect(from(page)).toHaveValue('joe@example.com')
    await expect(body(page)).toHaveValue(/Example Labs LLC \(mobile\)$/)
    await expect(page.getByRole('status').filter({ hasText: 'Signature not updated' })).toHaveCount(1)
  })

  test('Add signature puts the From address\'s signature back, once', async ({ page }) => {
    await page.goto('compose')
    const add = page.getByRole('button', { name: 'Add signature' })
    await expect(add).toBeEnabled()
    await expect(add).toHaveAttribute('title', /signature/)
    // It sits on the row with Send, Save draft and Discard.
    const row = page.locator('.send-bar .row')
    await expect(row.getByRole('button', { name: 'Add signature' })).toBeVisible()
    await expect(body(page)).toHaveValue('\n\n' + SIG)
    // The user deletes everything and writes; Add signature adds it again.
    await body(page).fill('Short note.')
    await add.click()
    await expect(body(page)).toHaveValue('Short note.\n\n' + SIG)
    await add.click()
    await expect(body(page)).toHaveValue('Short note.\n\n' + SIG)
    // After a From change, the new address's signature.
    await pickFrom(page, /joe@example\.com/)
    await expect(body(page)).toHaveValue('Short note.\n\n' + JOE_SIG)
  })

  test('Add signature on an address with no signature says so', async ({ page }) => {
    await putPrefs(page, {
      ...saved,
      identities: { addresses: [{ email: 'jo@example.com', name: 'Jo', signature: '', replyTo: '', default: true }] },
      signature: { enabled: true, sigFirst: false }
    })
    await page.goto('compose')
    await expect(from(page)).toHaveValue(/jo@example\.com/)
    await page.getByRole('button', { name: 'Add signature' }).click()
    await expect(page.getByText('This address has no signature.')).toBeVisible()
    await expect(body(page)).toHaveValue('')
    await expect(page.getByRole('button', { name: 'Add signature' })).toBeEnabled()
  })

  test('Add signature and the send bar stay compact on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('compose')
    const add = page.getByRole('button', { name: 'Add signature' })
    await expect(add).toBeInViewport({ ratio: 1 })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(wide).toBeLessThanOrEqual(0)
    const dir = process.env.BOOMAIL_E2E_SHOTS || testInfo.outputPath()
    await page.screenshot({ path: `${dir}/compose-add-signature-phone-${process.env.BOOMAIL_E2E_THEME || 'light'}.png` })
  })

  test('a wildcard entry takes only the name before the @', async ({ page }) => {
    await page.goto('compose')
    // The list shows the addresses only: no "default" and no "type the name" note.
    await page.getByRole('button', { name: 'Show addresses' }).click()
    const options = page.getByRole('option')
    await expect(options).toHaveCount(3)
    await expect(page.getByRole('listbox')).not.toContainText('default')
    await expect(page.getByRole('listbox')).not.toContainText('type the name')
    await page.keyboard.press('Escape')
    await pickFrom(page, /\*@jo\.example\.com/)
    await expect(fromSuffix(page)).toHaveText('@jo.example.com')
    await expect(from(page)).toBeFocused()
    await expect(page.getByText('Type the name before the @.')).toHaveCount(0)
    await page.keyboard.type('sales')
    await expect(from(page)).toHaveValue('sales')
    await expect(body(page)).toHaveValue('\n\n' + QUOTES_SIG)
  })

  test('header labels sit in one column beside their fields; send bar, message and attachments follow', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 })
    await page.goto('compose')
    const to = page.getByRole('textbox', { name: 'To', exact: true })
    await expect(to).toBeVisible({ timeout: 30000 })
    // The kit's own labels, beside the fields (labelPosition="side").
    const labels = page.locator('.from-field label, .editor-headers label')
    await expect(labels).toHaveText(['From', 'To', 'Cc', 'Bcc', 'Subject'])
    const fields = [from(page), to, ...['Cc', 'Bcc', 'Subject'].map(name => page.getByRole('textbox', { name, exact: true }))]
    const lb = await Promise.all((await labels.all()).map(l => l.boundingBox()))
    const fb = await Promise.all(fields.map(f => f.boundingBox()))
    for (let i = 0; i < 5; i++) {
      // Same line: the label's middle is inside the field's height; the label is left of the field.
      const mid = lb[i].y + lb[i].height / 2
      expect(mid).toBeGreaterThan(fb[i].y)
      expect(mid).toBeLessThan(fb[i].y + fb[i].height)
      expect(lb[i].x + lb[i].width).toBeLessThanOrEqual(fb[i].x)
      // One column: every label starts at the same x and every field box lines up
      // (the From input sits a little inside its box).
      expect(Math.abs(lb[i].x - lb[0].x)).toBeLessThan(2)
      expect(Math.abs(fb[i].x - fb[1].x)).toBeLessThan(i === 0 ? 12 : 2)
    }
    // Compact fields: about 28 px tall.
    for (const f of fb.slice(1)) expect(f.height).toBeLessThan(31)
    const top = async sel => (await page.locator(sel).first().boundingBox()).y
    const order = [await top('.compose-fields'), await top('.send-bar'), await top('.editor-body'), await top('.attachments-panel')]
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // Compact header: five rows of fields fit in well under 250 px.
    const head = await page.locator('.compose-fields').boundingBox()
    expect(head.height).toBeLessThan(250)
    // The size budget sits with the attachments, not in the action bar.
    await expect(page.locator('.attachments-panel .size')).toContainText('of 40 MB')
    await expect(page.locator('.send-bar .size')).toHaveCount(0)
  })

  test('the message box is a modest size and the user can make it taller', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 })
    await page.goto('compose')
    await expect(body(page)).toBeVisible({ timeout: 30000 })
    const box = await body(page).boundingBox()
    expect(box.height).toBeGreaterThan(150)
    expect(box.height).toBeLessThan(400)
    expect(await body(page).evaluate(e => getComputedStyle(e).resize)).toBe('vertical')
    // Typing a long text does not grow the box.
    await body(page).fill('line\n'.repeat(60))
    expect((await body(page).boundingBox()).height).toBeCloseTo(box.height, 0)
  })

  test('Discard has a visible border like Save draft', async ({ page }) => {
    await page.goto('compose')
    const discard = page.getByRole('button', { name: 'Discard', exact: true })
    await expect(discard).toBeVisible({ timeout: 30000 })
    // BOOMAIL_E2E_THEME=dompie checks the theme the user reported.
    if (process.env.BOOMAIL_E2E_THEME) await expect(page.locator('html')).toHaveAttribute('data-bm-theme', process.env.BOOMAIL_E2E_THEME)
    const style = el => {
      const c = getComputedStyle(el)
      return { width: parseFloat(c.borderTopWidth), color: c.borderTopColor, style: c.borderTopStyle, bg: getComputedStyle(el.closest('.send-bar')).backgroundColor }
    }
    const d = await discard.evaluate(style)
    const s = await page.getByRole('button', { name: 'Save draft', exact: true }).evaluate(style)
    expect(d.width).toBeGreaterThan(0)
    expect(d.style).not.toBe('none')
    expect(d.color).not.toMatch(/rgba\(\d+, \d+, \d+, 0\)|transparent/)
    expect(d).toEqual(s)
  })

  // User decision: on a phone the labels stay on their field's line too.
  test('labels stay beside the fields on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('compose')
    const to = page.getByRole('textbox', { name: 'To', exact: true })
    await expect(to).toBeVisible({ timeout: 30000 })
    const label = await page.locator('.editor-headers label', { hasText: /^To$/ }).boundingBox()
    const field = await to.boundingBox()
    expect(label.x + label.width).toBeLessThanOrEqual(field.x + 1)
    const mid = label.y + label.height / 2
    expect(mid).toBeGreaterThan(field.y)
    expect(mid).toBeLessThan(field.y + field.height)
    expect(field.x + field.width).toBeLessThanOrEqual(390)
  })

  test('priority and read receipt are on the options row', async ({ page }) => {
    await page.goto('compose')
    await page.getByRole('button', { name: /Priority: Normal/ }).click()
    await page.getByRole('menuitem', { name: 'High' }).click()
    await expect(page.getByRole('button', { name: /Priority: High/ })).toBeVisible()
    const mdn = page.getByRole('checkbox', { name: 'Request read receipt' })
    await mdn.check()
    await expect(mdn).toBeChecked()
    // Bcc is always there; there is no toggle.
    await expect(page.getByRole('textbox', { name: 'Bcc', exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'Bcc' })).toHaveCount(0)
    // The options sit on one row.
    const menu = await page.getByRole('button', { name: /Priority: High/ }).boundingBox()
    const box = await mdn.boundingBox()
    expect(Math.abs((menu.y + menu.height / 2) - (box.y + box.height / 2))).toBeLessThan(12)
  })
})
