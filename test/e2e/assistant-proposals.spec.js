// The assistant's proposal cards on the fake provider and fake MailStore
// (plan #ai-decisions Drafts and Moves): nothing happens until the user
// clicks. Open in compose opens a normal reply (or forward, or new message)
// with the draft's text at the top; sending it marks the original answered
// and goes back to its folder. With compose open, Insert or Replace. Moves: the user changes a target,
// unchecks one, and Accept moves only the checked one; the list updates.
import { test, expect } from '@playwright/test'
import { onlyOnFakes, startAi, pane, items, card, ask, idle, folder, ref } from './assistant-helpers.js'

onlyOnFakes()

const BODY = 'Hello,\n\nthanks, we will pay invoice 2026-117 by [date].\n\nBest regards'
const field = (page, name) => page.locator('.compose, main').first().getByLabel(name, { exact: true })

// Flags of one message on the fake MailStore.
async function flagsOf(page, folderName, uid) {
  const r = await page.request.get(`api/messages?${new URLSearchParams({ folder: folderName, size: '200' })}`, { headers: { 'X-Boomail': '1' } })
  expect(r.ok()).toBe(true)
  return (await r.json()).messages.find(m => m.uid === uid)?.flags || {}
}

test('Open in compose opens a reply with the text on top; Send marks the original answered and goes back to INBOX', async ({ page }) => {
  await startAi(page, './message?folder=INBOX&uid=1')
  await expect(pane(page).locator('[data-chip]')).toContainText(['This message'])
  await ask(page, 'draft-reply', 'Draft a reply')
  await idle(page)
  const draft = card(page, 'draft')
  await expect(draft).toContainText('Draft: reply')
  // Compose picks To, Cc and From for a reply, so the card shows only the subject and text.
  await expect(draft).toContainText('Re: Invoice 2026-117')
  await expect(draft.locator('pre')).toHaveText(BODY)
  await expect(draft).toContainText('Open in compose opens a reply to "Invoice 2026-117" with this text at the top')
  await expect(draft.locator('[data-action="insert"]')).toHaveCount(0)
  await expect(draft.locator('[data-action="replace"]')).toHaveCount(0)
  await expect(items(page, 'answer')).toContainText('I suggested a short reply.')
  const drafts = (await folder(page, 'INBOX.Drafts')).length
  const sent = (await folder(page, 'INBOX.Sent')).length

  expect((await flagsOf(page, 'INBOX', 1)).answered).toBe(false)

  await draft.locator('[data-action="open-compose"]').click()
  // A normal reply to the message, not a saved draft.
  await expect(page).toHaveURL(/\/compose\?(?=.*mode=reply)(?=.*folder=INBOX)(?=.*uid=1)/)
  await expect(field(page, 'To')).toHaveValue(/billing@northwind\.example/)
  await expect(field(page, 'Subject')).toHaveValue(/Invoice 2026-117/)
  // The text first, then compose's own quote of the original.
  await expect(field(page, 'Message')).toHaveValue(/wrote:\n> /)
  expect(await field(page, 'Message').inputValue()).toMatch(new RegExp(`^${BODY.replace(/[[\]]/g, '\\$&')}\n\n`))
  await expect(pane(page)).toBeVisible()
  // Nothing saved or sent yet.
  expect((await folder(page, 'INBOX.Drafts')).length).toBe(drafts)
  expect((await folder(page, 'INBOX.Sent')).length).toBe(sent)

  // The pane has its own Send (chat); this is compose's.
  await page.locator('.send-bar').getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/boomail\/(\?folder=INBOX)?$/)
  expect((await flagsOf(page, 'INBOX', 1)).answered).toBe(true)
  expect((await folder(page, 'INBOX.Drafts')).length).toBe(drafts)
  expect((await folder(page, 'INBOX.Sent')).length).toBe(sent + 1)
})

test('with compose open, Insert and Replace put the draft into the editor', async ({ page }) => {
  await startAi(page, './compose')
  await expect(field(page, 'Subject')).toBeVisible()
  await field(page, 'Message').fill('Dear team,\n')
  await expect(pane(page).locator('[data-chip]')).toContainText(['This draft'])
  await ask(page, 'draft-reply', 'Draft a reply')
  await idle(page)
  const draft = card(page, 'draft')
  await expect(draft).toContainText('Replace sets From (when it is one of your addresses), To, Cc, Subject and the text of the open draft.')
  await expect(draft.locator('[data-action="insert"]')).toBeVisible()
  await expect(draft.locator('[data-action="replace"]')).toBeVisible()
  await expect(draft.locator('[data-action="open-compose"]')).toBeVisible()

  await draft.locator('[data-action="insert"]').click()
  await expect(draft).toContainText('Inserted into compose.')
  await expect(field(page, 'Message')).toHaveValue(/thanks, we will pay invoice 2026-117/)
  await expect(field(page, 'Subject')).toHaveValue('')

  await draft.locator('[data-action="replace"]').click()
  await expect(draft).toContainText('Replaced in compose.')
  await expect(field(page, 'To')).toHaveValue(/billing@northwind\.example/)
  await expect(field(page, 'Subject')).toHaveValue('Re: Invoice 2026-117')
  await expect(field(page, 'Message')).toHaveValue(new RegExp(`^${BODY.replace(/[[\]]/g, '\\$&')}`))
  await expect(page).toHaveURL(/\/compose/)
})

test('moves: change a target, uncheck one, Accept moves only the checked one', async ({ page }) => {
  await startAi(page)
  const list = page.locator('.message-list')
  await expect(list.getByRole('link', { name: 'Invoice 2026-117', exact: true })).toBeVisible()
  await ask(page, 'suggest-moves', 'Where should these invoices go?')
  await idle(page)
  await expect(items(page, 'tool')).toHaveText(['Listed 8 folders', 'Searched INBOX: 2 matches', 'Suggested 2 moves'])
  const moves = card(page, 'moves')
  const rows = moves.locator('li[data-ref]')
  await expect(rows).toHaveCount(2)
  const one = moves.locator(`li[data-ref="${ref(1)}"]`)
  const six = moves.locator(`li[data-ref="${ref(6)}"]`)
  await expect(one.locator('.bm-checkbox')).toContainText('Invoice 2026-117')
  await expect(one).toContainText('Northwind Billing')
  await expect(one).toContainText('Invoice from Northwind')
  await expect(one.locator('select option:checked')).toHaveText('Receipts')
  await expect(six.locator('.bm-checkbox')).toContainText('Invoice 2026-118')
  await expect(moves).toContainText('2 of 2 checked')
  // Nothing moved yet.
  expect((await folder(page, 'INBOX')).map(m => m.uid)).toEqual(expect.arrayContaining([1, 6]))

  await one.locator('select').selectOption({ label: 'Projects' })
  await six.getByRole('checkbox').uncheck()
  await expect(moves).toContainText('1 of 2 checked')
  await expect(six.locator('select')).toBeDisabled()
  const actions = []
  page.on('request', r => { if (r.url().includes('/api/messages/actions')) actions.push(r.postDataJSON()) })
  await moves.locator('[data-action="accept"]').click()
  await expect(moves).toContainText('Moved 1 messages.')
  expect(actions).toEqual([expect.objectContaining({ action: 'move', folder: 'INBOX', uids: [1], target: 'Projects' })])

  // The list follows; the fake store has the message in Projects.
  await expect(list.getByRole('link', { name: 'Invoice 2026-117', exact: true })).toHaveCount(0)
  await expect(list.getByRole('link', { name: 'Invoice 2026-118', exact: true })).toBeVisible()
  expect((await folder(page, 'Projects')).map(m => m.subject)).toContain('Invoice 2026-117')
  expect((await folder(page, 'Receipts')).map(m => m.subject)).not.toContain('Invoice 2026-118')
  await expect(moves.locator('[data-action="accept"]')).toBeDisabled()
})
