// Options › AI and the assistant pane toggle (plan #ai-ui), on the fake
// provider: without AI on there is no pane and no toggle; the user saves a
// key (only its last 4 characters show), turns the assistant on, picks a
// model and an effort and edits the memory; the toggle then shows and
// hides the pane, is remembered for the browser session, and Collapse in
// the pane hides it too.
import { test, expect } from '@playwright/test'
import { applyTheme } from './helpers.js'
import { AI_USER, KEY, onlyOnFakes, resetWorld, signIn, turnOn, pane, toggle, memory } from './assistant-helpers.js'

onlyOnFakes()

test.beforeEach(async ({ page }) => {
  await resetWorld(page)
})

test('without AI on there is no pane and no toggle, only the Options panel', async ({ page }) => {
  // test@example.com never turned AI on; ai@example.com has not yet either.
  for (const user of [{}, { user: AI_USER }]) {
    if (user.user) await signIn(page)
    else await signIn(page, { user: process.env.BOOMAIL_E2E_USER || 'test@example.com', password: process.env.BOOMAIL_E2E_PASSWORD || 'test' })
    await applyTheme(page)
    await page.goto('./')
    await expect(page.locator('.message-list, .bm-table, table').first()).toBeVisible()
    await expect(toggle(page)).toHaveCount(0)
    await expect(pane(page)).toHaveCount(0)
    await page.goto('./options/ai')
    await expect(page.getByRole('tab', { name: 'Assistant' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('No key saved.')).toBeVisible()
  }
})

test('turn on: save a key, pick model and effort, edit memory', async ({ page }) => {
  await signIn(page)
  await applyTheme(page)
  await page.goto('./options/ai')
  const panel = page.locator('.options-ai')
  await expect(panel.getByText('No key saved.')).toBeVisible()

  // The key: checked by the (fake) provider, saved, then only the last 4 show.
  await panel.getByLabel('New key').fill(KEY)
  await panel.getByRole('button', { name: 'Save key' }).click()
  await expect(panel.locator('.key-last4')).toHaveText('Key ending in …wxyz')
  await expect(panel.getByLabel('New key')).toHaveCount(0)
  expect(await page.content()).not.toContain(KEY)
  const info = await (await page.request.get('api/ai/key', { headers: { 'X-Boomail': '1' } })).json()
  expect(info).toMatchObject({ set: true, last4: 'wxyz' })
  expect(JSON.stringify(info)).not.toContain(KEY)

  // Check asks the provider again.
  await panel.getByRole('button', { name: 'Check' }).click()
  await expect(panel.locator('.check-result')).toHaveText('OpenRouter accepts the key.')

  // On, model Balanced, effort High, memory.
  await panel.getByLabel('Turn on the assistant').check()
  const model = panel.locator('.bm-select.model select')
  await expect(model).toBeEnabled()
  await model.selectOption({ label: 'Balanced · OpenAI: GPT-6.2 Sol' })
  await panel.locator('.bm-select.effort select').selectOption({ label: 'High' })
  await panel.locator('.memory textarea').fill('## Writing style\nPrefers short answers.\n')
  await expect(page.getByText('Unsaved changes')).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Assistant settings saved.')).toBeVisible()

  // The pane and its toggle show at once, with this model and effort.
  await expect(toggle(page)).toBeVisible()
  await expect(pane(page)).toBeVisible()

  await expect(pane(page).locator('[data-control="model"] select option:checked')).toHaveText('Balanced')
  await expect(pane(page).locator('[data-control="effort"] select option:checked')).toHaveText('High effort')

  // Saved: prefs and the memory file, and the form after a reload.
  const prefs = await (await page.request.get('api/prefs')).json()
  expect(prefs.ai).toMatchObject({ enabled: true, model: 'openai/gpt-6.2-sol', effort: 'high' })
  expect((await memory(page, 'user')).text).toContain('Prefers short answers.')
  await page.reload()
  await expect(panel.locator('.key-last4')).toHaveText('Key ending in …wxyz')
  await expect(panel.getByLabel('Turn on the assistant')).toBeChecked()
  await expect(panel.locator('.bm-select.model select option:checked')).toHaveText('Balanced · OpenAI: GPT-6.2 Sol')
  await expect(panel.locator('.bm-select.effort select option:checked')).toHaveText('High')
  await expect(panel.locator('.memory textarea')).toHaveValue(/Prefers short answers\./)
})

test('turning the assistant off hides the pane and the toggle', async ({ page }) => {
  await signIn(page)
  await turnOn(page)
  await applyTheme(page)
  await page.goto('./options/ai')
  await expect(toggle(page)).toBeVisible()
  await page.locator('.options-ai').getByLabel('Turn on the assistant').uncheck()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Assistant settings saved.')).toBeVisible()
  await expect(toggle(page)).toHaveCount(0)
  await expect(pane(page)).toHaveCount(0)
})

test('the toggle hides and shows the pane and is remembered', async ({ page }) => {
  await signIn(page)
  await turnOn(page)
  await applyTheme(page)
  await page.goto('./')
  const t = toggle(page)
  await expect(pane(page)).toBeVisible()
  await expect(t).toHaveAttribute('title', 'Hide assistant')
  await expect(t).toHaveAttribute('aria-pressed', 'true')
  await expect(t).toHaveAttribute('aria-controls', 'bm-aside')
  await expect(t.locator('[data-icon]').first()).toHaveAttribute('data-icon', 'assistant')
  // Labelled Agent, just left of Options.
  await expect(t).toHaveText('Agent')
  const box = await t.boundingBox()
  const options = await page.locator('header.top-bar [data-nav="options"]').boundingBox()
  expect(box.x + box.width).toBeLessThanOrEqual(options.x)
  expect(options.x - (box.x + box.width)).toBeLessThan(12)

  await t.click()
  await expect(pane(page)).toBeHidden()
  await expect(t).toHaveAttribute('title', 'Show assistant')
  await expect(t).toHaveAttribute('aria-pressed', 'false')
  await expect(t.locator('[data-icon]').first()).toHaveAttribute('data-icon', 'assistantOff')

  // Remembered for the browser session: a reload and another page keep it hidden.
  await page.reload()
  await expect(toggle(page)).toHaveAttribute('title', 'Show assistant')
  await expect(pane(page)).toBeHidden()
  await page.goto('./options/general')
  await expect(pane(page)).toBeHidden()

  await toggle(page).click()
  await expect(pane(page)).toBeVisible()
  await page.reload()
  await expect(pane(page)).toBeVisible()
})

test('Collapse in the pane header hides the pane', async ({ page }) => {
  await signIn(page)
  await turnOn(page)
  await applyTheme(page)
  await page.goto('./')
  await expect(pane(page)).toBeVisible()
  await pane(page).locator('[data-action="collapse"]').click()
  await expect(pane(page)).toBeHidden()
  await expect(toggle(page)).toHaveAttribute('title', 'Show assistant')
  await toggle(page).click()
  await expect(pane(page)).toBeVisible()
})
