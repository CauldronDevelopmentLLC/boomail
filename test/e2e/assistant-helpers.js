// Helpers for the AI assistant specs (test/e2e/assistant*.spec.js, phase 4).
// They run on the fake MailStore and the scripted fake provider that
// playwright.config.js turns on (test/fixtures/ai/site.json, NUXT_AI_PROVIDER
// fake). A chat that starts with "[fake:<script>] " plays
// test/fixtures/ai/providers/<script>.json, so no test reaches a model.
import { test, expect } from '@playwright/test'
import { applyTheme } from './helpers.js'

// The fixture user with the AI mail (test/fixtures/mail/config.json).
export const AI_USER = 'ai@example.com'
export const AI_PASSWORD = 'ai'
export const UIDV = 1762000001
export const ref = (uid, folder = 'INBOX') => `${folder}/${UIDV}/${uid}`
// A key the fake provider accepts (its checkKey says ok for any key).
export const KEY = 'sk-or-v1-e2e-fake-key-wxyz'

const H = { 'X-Boomail': '1' }

// The assistant specs need the fake provider and the e2e reset route of a
// local dev server; on staging (BOOMAIL_E2E_URL) they do not run.
export function onlyOnFakes() {
  test.skip(!!process.env.BOOMAIL_E2E_URL, 'The assistant specs run only on the local fake backends.')
}

// Puts the fake mail world, prefs, AI keys and memory back to the fixtures
// and ends every session (and so every running turn), as global-setup does.
export async function resetWorld(page) {
  const r = await page.request.post('api/e2e/reset')
  expect(r.ok(), `e2e reset: ${r.status()}`).toBe(true)
}

export async function signIn(page, { user = AI_USER, password = AI_PASSWORD } = {}) {
  const res = await page.request.post('api/auth/login', { headers: H, data: { email: user, password } })
  expect(res.ok(), `login ${user}: ${res.status()}`).toBe(true)
  return res
}

// Turns the assistant on for the signed-in user through the routes the
// Options panel uses (assistant-options.spec.js does it through the UI).
export async function turnOn(page, { ai = {} } = {}) {
  const k = await page.request.put('api/ai/key', { headers: H, data: { key: KEY } })
  expect(k.ok(), `save key: ${k.status()} ${await k.text()}`).toBe(true)
  const doc = await (await page.request.get('api/prefs')).json()
  doc.ai = { ...doc.ai, enabled: true, ...ai }
  const p = await page.request.put('api/prefs', { headers: H, data: doc })
  expect(p.ok(), `prefs: ${p.status()}`).toBe(true)
}

// Reset, sign in as ai@example.com with the assistant on, open path. On a
// phone the pane starts closed: pass { open: false }.
export async function startAi(page, path = './', { open = true } = {}) {
  await resetWorld(page)
  await signIn(page)
  await turnOn(page)
  await applyTheme(page)
  await page.goto(path)
  await expect(toggle(page)).toBeVisible()
  if (open) await expect(pane(page)).toBeVisible()
}

export const pane = page => page.locator('.ai-pane')
export const toggle = page => page.locator('.aside-toggle')
export const input = page => pane(page).locator('[data-control="input"] textarea')
export const action = (page, name) => pane(page).locator(`[data-action="${name}"]`)
export const items = (page, kind) => pane(page).locator(kind ? `.ai-item[data-kind="${kind}"]` : '.ai-item')
export const card = (page, kind) => pane(page).locator(`.ai-card[data-card="${kind}"]`)
export const body = page => pane(page).locator('.ai-pane__body')

// Types "[fake:<script>] text" and presses Enter.
export async function ask(page, script, text = 'Hello') {
  await input(page).fill(`[fake:${script}] ${text}`)
  await input(page).press('Enter')
}

// The turn has ended (done, stopped, error or pause).
export async function idle(page, timeout = 15000) {
  await expect(body(page)).toHaveAttribute('aria-busy', 'false', { timeout })
}

export async function running(page) {
  await expect(body(page)).toHaveAttribute('aria-busy', 'true')
}

// The kit select as the user picks an option by its label.
export async function pick(select, label) {
  await select.locator('select').selectOption({ label })
}

// Reads one memory file through the API (the page's session).
export async function memory(page, scope = 'user', key) {
  const q = new URLSearchParams({ scope, ...(key ? { key } : {}) })
  const r = await page.request.get(`api/ai/memory?${q}`, { headers: H })
  expect(r.ok()).toBe(true)
  return r.json()
}

// Messages of a folder on the fake MailStore: [{ uid, subject }].
export async function folder(page, name) {
  const r = await page.request.get(`api/messages?${new URLSearchParams({ folder: name, size: '200' })}`, { headers: H })
  expect(r.ok(), `list ${name}: ${r.status()}`).toBe(true)
  return (await r.json()).messages.map(m => ({ uid: m.uid, subject: m.subject }))
}
