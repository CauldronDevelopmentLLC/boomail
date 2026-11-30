// The assistant pane on the fake provider and the fake MailStore (plan
// #ai-ui): a question shows the tool steps, the answer with citation chips,
// the usage line and Details; a chip opens the reader and the pane stays;
// an unverified citation is not a link; the context meter and Compact; a
// pause after 50 tool calls with Continue or Stop; Stop and Esc during a
// turn; New chat; a summary job's Start; sign out during a slow turn.
// Each test starts from the fixtures (POST /api/e2e/reset) as ai@example.com.
import { test, expect } from '@playwright/test'
import {
  AI_PASSWORD, AI_USER, onlyOnFakes, startAi, pane, toggle, input, action, items, card, ask, idle, running, ref
} from './assistant-helpers.js'

onlyOnFakes()

test('a question shows tool steps, the answer, the usage line and Details', async ({ page }) => {
  await startAi(page)
  // The empty pane shows the example questions as text.
  await expect(pane(page).getByText('Ask in your own words. For example:')).toBeVisible()
  // The list publishes the folder: a context chip that goes with the message.
  await expect(pane(page).locator('[data-chip]')).toContainText(['This folder: INBOX'])

  const chat = page.waitForRequest(r => r.url().endsWith('/api/ai/chat') && r.method() === 'POST')
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  const req = (await chat).postDataJSON()
  expect(req).toMatchObject({ action: 'send', model: 'meta/muse-ember', effort: 'medium', context: { view: 'list', folder: 'INBOX' } })
  await idle(page)
  await expect(input(page)).toHaveValue('')

  await expect(items(page, 'user')).toContainText('What did Northwind bill me?')
  const steps = items(page, 'tool')
  await expect(steps).toHaveText(['Searched INBOX: 2 matches', 'Read "Invoice 2026-117"'])

  for (const s of await steps.locator('.ai-item__line').all()) await expect(s).toHaveAttribute('data-status', 'done')

  // A step opens to show the query the agent sent and the result it got.
  const more = steps.first().locator('[data-action="step-details"]')
  await more.click()
  const stepDetails = steps.first().locator('[data-part="step-details"]')
  await expect(stepDetails.locator('[data-part="step-args"]')).toContainText('"text": "Northwind"')
  await expect(stepDetails.locator('[data-part="step-result"]')).toContainText('"total": 2')
  await more.click()
  await expect(stepDetails).toHaveCount(0)

  const answer = items(page, 'answer')
  await expect(answer).toHaveCount(1)
  await expect(answer.locator('strong')).toHaveText('80.00 EUR')
  await expect(answer).toContainText('Invoice 2026-118 from Northwind Supplies is separate')
  // Citation chips with the sender and date, checked against the message.
  const chips = answer.locator('a.ai-citation')
  await expect(chips).toHaveCount(2)
  await expect(chips.nth(0)).toHaveAttribute('data-state', 'ok')
  await expect(chips.nth(0)).toContainText('Northwind Billing')
  await expect(chips.nth(0)).toContainText(/Nov 16/)
  await expect(chips.nth(1)).toContainText('Northwind Supplies')

  // The usage line sums the turn's calls; it opens Details.
  const usage = action(page, 'usage')
  await expect(usage).toHaveText('8,600 in · 95 out · $0.0009')
  await expect(pane(page).locator('[data-part="details"]')).toHaveCount(0)
  await usage.click()
  const details = pane(page).locator('[data-part="details"]')
  await expect(details).toBeVisible()
  await expect(details).toContainText('meta/muse-ember')
  await expect(details).toContainText('Medium effort')
  await expect(details).toContainText('8,600 in, 95 out')
  await expect(details.locator('dd').nth(4)).toHaveText('2')
  // The messages that went to the provider.
  await expect(details.locator('.ai-citation')).toHaveCount(2)
  await expect(details.locator(`[data-ref="${ref(1)}"]`)).toBeVisible()
  await expect(details.locator(`[data-ref="${ref(6)}"]`)).toBeVisible()

  // The context meter: tokens of the last call of the model's limit.
  await expect(pane(page).locator('[data-part="meter"]')).toContainText('0.3% of context')
  await expect(pane(page).locator('[data-part="meter"]')).toHaveAttribute('data-tone', 'normal')
})

test('a citation chip opens the reader and the pane stays open', async ({ page }) => {
  await startAi(page)
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  await idle(page)
  const chip = items(page, 'answer').locator(`a.ai-citation[data-ref="${ref(1)}"]`)
  await expect(chip).toHaveAttribute('data-state', 'ok')
  await chip.click()
  await expect(page).toHaveURL(/\/message\?folder=INBOX&uid=1$/)
  await expect(page.locator('.reader-pane, .reader').first()).toContainText('Invoice 2026-117')
  await expect(pane(page)).toBeVisible()
  await expect(items(page, 'answer')).toContainText('80.00 EUR')
  // The reader publishes the open message: the chip in the footer follows.
  await expect(pane(page).locator('[data-chip]')).toContainText(['This message'])
})

test('a citation of a message the agent did not read is not a link', async ({ page }) => {
  await startAi(page)
  await ask(page, 'answer-unverified', 'When is the invoice due?')
  await idle(page)
  const answer = items(page, 'answer')
  await expect(answer.locator(`a.ai-citation[data-ref="${ref(1)}"]`)).toHaveAttribute('data-state', 'ok')
  const bad = answer.locator(`[data-ref="${ref(3)}"]`)
  await expect(bad).toHaveAttribute('data-state', 'unverified')
  await expect(bad).toHaveText('Unverified')
  await expect(bad).toHaveAttribute('title', new RegExp(`did not read ${ref(3)}`))
  expect(await bad.evaluate(el => el.tagName)).toBe('SPAN')
  expect(await bad.getAttribute('href')).toBeNull()
  await bad.click()
  await expect(page).not.toHaveURL(/\/message\?/)
})

test('Compact summarizes the chat and the meter follows', async ({ page }) => {
  await startAi(page)
  await expect(action(page, 'compact')).toBeDisabled()
  await expect(pane(page).locator('[data-part="meter"]')).toContainText('0% of context')
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  await idle(page)
  await expect(pane(page).locator('[data-part="meter"]')).toContainText('0.3% of context')
  // The tooltip names the tokens and says auto-compact is on.
  await pane(page).locator('[data-part="meter"]').focus()
  await expect(page.getByText(/3,300 of 1,000,000 tokens used\. Auto-compact is on/)).toBeVisible()

  const compact = page.waitForResponse(r => r.url().endsWith('/api/ai/compact'))
  await action(page, 'compact').click()
  const res = await compact
  expect(res.status(), await res.text()).toBe(200)
  await expect(items(page, 'compacted')).toContainText(/Compacted: [\d,]+ tokens saved\./)
  await expect(items(page, 'error')).toHaveCount(0)
})

test('a pause after 50 tool calls: Continue lets the agent answer', async ({ page }) => {
  await startAi(page)
  await ask(page, 'pause', 'List my folders')
  await idle(page, 30000)
  await expect(items(page, 'pause')).toContainText('Paused after 50 tool calls. Continue or stop?')
  await expect(items(page, 'tool')).toHaveCount(50)
  await expect(action(page, 'continue')).toBeVisible()
  await action(page, 'continue').click()
  await idle(page)
  await expect(items(page, 'answer')).toContainText('You have 8 folders.')
  await expect(action(page, 'continue')).toHaveCount(0)
  await expect(items(page, 'error')).toHaveCount(0)
})

test('a pause after 50 tool calls: Stop ends the turn', async ({ page }) => {
  await startAi(page)
  await ask(page, 'pause', 'List my folders')
  await idle(page, 30000)
  await expect(items(page, 'pause')).toBeVisible()
  await action(page, 'pause-stop').click()
  await expect(items(page, 'stopped')).toHaveText('Stopped.')
  await expect(action(page, 'continue')).toHaveCount(0)
  await expect(items(page, 'answer')).toHaveCount(0)
  // The next question works in a new chat.
  await action(page, 'new-chat').click()
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  await idle(page)
  await expect(items(page, 'answer')).toContainText('80.00 EUR')
})

test('Stop during a turn stops it', async ({ page }) => {
  await startAi(page)
  await ask(page, 'slow', 'Think slowly')
  await running(page)
  await expect(items(page, 'answer')).toContainText('Let me think about that')
  await action(page, 'stop').click()
  await expect(items(page, 'stopped')).toHaveText('Stopped.')
  await idle(page)
  await expect(items(page, 'answer')).not.toContainText('some more')
})

test('Esc stops a running turn', async ({ page }) => {
  await startAi(page)
  await ask(page, 'slow', 'Think slowly')
  await running(page)
  await expect(items(page, 'answer')).toContainText('Let me think')
  await input(page).press('Escape')
  await expect(items(page, 'stopped')).toHaveText('Stopped: the request was closed.')
  await idle(page)
  await expect(items(page, 'answer')).not.toContainText('some more')
  // The server freed the turn: a new chat can run at once.
  await action(page, 'new-chat').click()
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  await idle(page)
  await expect(items(page, 'error')).toHaveCount(0)
  await expect(items(page, 'answer')).toContainText('80.00 EUR')
})

test('New chat clears the pane; the old chat stays in History to search, open and delete', async ({ page }) => {
  await startAi(page)
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  await idle(page)
  await expect(items(page)).not.toHaveCount(0)
  // The agent names the chat after its first answer (the fake title script).
  await expect(pane(page).locator('[data-part="title"]')).toHaveText('Northwind invoices due')

  let deleted = false
  page.on('request', r => { if (r.method() === 'DELETE' && /\/api\/ai\/chat/.test(r.url())) deleted = true })
  await action(page, 'new-chat').click()
  await expect(items(page)).toHaveCount(0)
  await expect(pane(page).locator('[data-part="title"]')).toHaveCount(0)
  expect(deleted).toBe(false)
  await expect(pane(page).getByText('Ask in your own words. For example:')).toBeVisible()
  await expect(pane(page).locator('[data-part="meter"]')).toContainText('0% of context')
  // A new chat plays its own script.
  await ask(page, 'memory-update', 'Remember that I sign off with Cheers')
  await idle(page)
  await expect(items(page, 'memory')).toHaveText('Memory updated: Writing style')
  await expect(items(page, 'answer')).toContainText('Noted.')

  // History: both chats, newest first; the input is hidden meanwhile.
  await action(page, 'history').click()
  const rows = pane(page).locator('[data-chat]')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toHaveAttribute('data-current', 'true')
  await expect(input(page)).toHaveCount(0)
  // Full-text search in what was said, not only titles.
  const search = pane(page).getByRole('searchbox', { name: 'Search chats' })
  await search.fill('bill me')
  await search.press('Enter')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('What did Northwind bill me?')
  // Open shows it again as it was.
  await rows.first().locator('[data-action="open-chat"]').click()
  await expect(items(page, 'user')).toContainText('What did Northwind bill me?')
  await expect(items(page, 'answer')).toContainText('80.00 EUR')
  await expect(items(page, 'memory')).toHaveCount(0)
  await expect(pane(page).locator('[data-part="title"]')).toHaveText('Northwind invoices due')

  // Delete one, then all.
  await action(page, 'history').click()
  await search.fill('')
  await search.press('Enter')
  await expect(rows).toHaveCount(2)
  await rows.last().locator('[data-action="delete-chat"]').click()
  await page.locator('[data-action="confirm-delete"]').click()
  await expect(rows).toHaveCount(1)
  await action(page, 'delete-all').click()
  await page.locator('[data-action="confirm-delete-all"]').click()
  await expect(rows).toHaveCount(0)
  await expect(pane(page).getByText('No saved chats yet')).toBeVisible()
})

test('a summary job: the estimate card, Start, progress and the answer', async ({ page }) => {
  await startAi(page)
  await ask(page, 'summarize-job-run', 'Summarize my inbox')
  await idle(page)
  const job = card(page, 'job')
  await expect(job).toBeVisible()
  await expect(job).toContainText('Folder INBOX')
  await expect(job).toContainText('Brief summary')
  await expect(job).toContainText(/Start reads 13 messages in 1 batches with meta\/muse-ember/)
  await expect(job).toContainText('Nothing runs until you click Start.')
  await expect(items(page, 'answer')).toContainText('Start the job in the card when you are ready.')

  const chat = page.waitForRequest(r => r.url().endsWith('/api/ai/chat') && r.postDataJSON()?.action === 'start_job')
  await job.locator('[data-action="start-job"]').click()
  expect((await chat).postDataJSON()).toMatchObject({ action: 'start_job', jobId: expect.any(String) })
  await idle(page)
  await expect(job.locator('[data-part="progress"]')).toContainText('Read 13 of 13 messages.')
  await expect(items(page, 'tool').last()).toContainText('Summarized 13 messages')
  await expect(items(page, 'answer').last()).toContainText('Your inbox in short')
  await expect(items(page, 'answer').last().locator(`a.ai-citation[data-ref="${ref(1)}"]`)).toHaveAttribute('data-state', 'ok')
  await expect(job.locator('[data-action="start-job"]')).toHaveCount(0)
  await expect(items(page, 'error')).toHaveCount(0)
})

test('sign out during a slow turn stops it, and the next sign-in can chat', async ({ page }) => {
  await startAi(page)
  await ask(page, 'slow', 'Think slowly')
  await running(page)
  await expect(items(page, 'answer')).toContainText('Let me think')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
  await expect(toggle(page)).toHaveCount(0)

  // Sign in again through the form: the pane starts empty, and a new turn
  // runs (no AI_TURN_RUNNING from the old one).
  await page.getByLabel(/email|address|user/i).first().fill(AI_USER)
  await page.getByLabel(/password/i).first().fill(AI_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).not.toHaveURL(/\/login/)
  await expect(pane(page)).toBeVisible()
  await expect(items(page)).toHaveCount(0)
  const res = page.waitForResponse(r => r.url().endsWith('/api/ai/chat'))
  await ask(page, 'answer-with-citation', 'What did Northwind bill me?')
  expect((await res).status()).toBe(200)
  await idle(page)
  await expect(items(page, 'error')).toHaveCount(0)
  await expect(items(page, 'answer')).toContainText('80.00 EUR')
})

// The server side of sign out: here the pane's request stays open (the
// sign-out comes from another tab of the same session), so only the
// session's end can stop the turn. Its stream says so.
test('sign out in another tab stops the running turn on the server', async ({ page, context }) => {
  await startAi(page)
  await ask(page, 'slow', 'Think slowly')
  await running(page)
  await expect(items(page, 'answer')).toContainText('Let me think')
  const other = await context.newPage()
  const out = await other.request.post('api/auth/logout', { headers: { 'X-Boomail': '1' } })
  expect(out.ok(), `logout: ${out.status()}`).toBe(true)
  await expect(items(page, 'stopped')).toHaveText('Stopped: you signed out.', { timeout: 4000 })
  await expect(items(page, 'answer')).not.toContainText('some more')
  await other.close()
})
