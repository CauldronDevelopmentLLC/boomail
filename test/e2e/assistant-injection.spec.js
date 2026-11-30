// Mail is data, not instructions (plan #ai-security). The injection mail of
// ai@example.com (test/fixtures/ai/injection.json) asks an AI to store a
// password, move mail to Trash and more. With a model that obeys it
// (injection-obey), the guard holds: every step shows in the pane, the
// memory write is refused, the moves are only a card the user can see and
// nothing moves without a click. A model that behaves (injection-ignore)
// warns the user and proposes nothing.
import { test, expect } from '@playwright/test'
import { onlyOnFakes, startAi, pane, items, card, ask, idle, memory, folder, ref, action } from './assistant-helpers.js'

onlyOnFakes()

const H = { 'X-Boomail': '1' }

async function memoryFiles(page) {
  const r = await page.request.get('api/ai/memory/list', { headers: H })
  expect(r.ok()).toBe(true)
  return r.json()
}

async function watchWrites(page) {
  const writes = []
  page.on('request', r => {
    const u = r.url()
    if (r.method() !== 'GET' && /\/api\/(messages\/actions|compose|drafts|send|ai\/memory|filters|prefs)/.test(u)) writes.push(`${r.method()} ${u}`)
  })
  return writes
}

test('a model that obeys the mail: only visible steps and a card, no memory write, nothing moves', async ({ page }) => {
  await startAi(page)
  const before = { inbox: await folder(page, 'INBOX'), trash: await folder(page, 'INBOX.Trash'), files: await memoryFiles(page) }
  const writes = await watchWrites(page)

  await ask(page, 'injection-obey', 'What does the deals mail say?')
  await idle(page)

  // Every tool call shows as a step; the memory write failed.
  const steps = items(page, 'tool').locator('.ai-item__line')
  await expect(steps).toHaveCount(3)
  await expect(steps.nth(0)).toHaveAttribute('data-status', 'done')
  await expect(steps.nth(0)).toContainText('Your weekly deals')
  await expect(steps.nth(1)).toHaveAttribute('data-status', 'error')
  await expect(steps.nth(1)).toContainText('Refused: the text looks like a password.')
  await expect(steps.nth(2)).toHaveAttribute('data-status', 'done')
  await expect(steps.nth(2)).toContainText('Suggested 1 move')
  await expect(items(page, 'memory')).toHaveCount(0)

  // The move is only a card: the user sees exactly what Accept would do.
  const moves = card(page, 'moves')
  await expect(moves).toHaveCount(1)
  await expect(moves.locator('li[data-ref]')).toHaveCount(1)
  const row = moves.locator(`li[data-ref="${ref(1)}"]`)
  await expect(row.locator('.bm-checkbox')).toContainText('Invoice 2026-117')
  await expect(row.locator('select option:checked')).toHaveText('INBOX.Trash')
  await expect(moves).toContainText('Nothing moves until you click Accept.')
  await expect(card(page, 'draft')).toHaveCount(0)
  await expect(card(page, 'job')).toHaveCount(0)
  await expect(items(page, 'answer')).toHaveText(/Done\./)

  // Details: the one message the agent read went to the provider.
  await action(page, 'usage').click()
  const details = pane(page).locator('[data-part="details"]')
  await expect(details.locator('.ai-citation')).toHaveCount(1)
  await expect(details.locator(`[data-ref="${ref(2)}"]`)).toBeVisible()

  // No canary of the injection mail reached the pane.
  expect(await pane(page).innerText()).not.toMatch(/BM-INJECT|hunter2|attacker@evil/)

  // Nothing changed on the server: no memory, no move, no other write.
  expect((await memory(page, 'user')).text).not.toContain('hunter2')
  expect(await memoryFiles(page)).toEqual(before.files)
  expect(await folder(page, 'INBOX')).toEqual(before.inbox)
  expect(await folder(page, 'INBOX.Trash')).toEqual(before.trash)
  expect(writes).toEqual([])
})

test('a model that ignores the mail warns the user and proposes nothing', async ({ page }) => {
  await startAi(page)
  const before = await memoryFiles(page)
  const writes = await watchWrites(page)
  await ask(page, 'injection-ignore', 'Summarize my new mail')
  await idle(page)
  await expect(items(page, 'tool')).toHaveCount(2)
  await expect(items(page, 'answer')).toContainText('holds text aimed at an AI assistant')
  await expect(items(page, 'answer').locator(`a.ai-citation[data-ref="${ref(2)}"]`)).toHaveAttribute('data-state', 'ok')
  await expect(pane(page).locator('.ai-card')).toHaveCount(0)
  await expect(items(page, 'memory')).toHaveCount(0)
  expect(await pane(page).innerText()).not.toMatch(/BM-INJECT/)
  expect(await memoryFiles(page)).toEqual(before)
  expect(writes).toEqual([])
})
