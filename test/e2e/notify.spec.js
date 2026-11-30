// Notify: the /api/events stream, the unseen count in the title, browser
// notifications and the Notifications options panel. Runs on the fake
// backends (BOOMAIL_BACKEND=fake).

import { test, expect } from '@playwright/test'
import messages from '../../layers/notify/messages.js'
import { login } from './helpers.js'

// Records notifications and puts the tab in the background.
function fakeBrowserNotifications() {
  window.__notes = []
  class RecordingNotification {
    static permission = 'granted'
    static requestPermission() { return Promise.resolve('granted') }
    constructor(title, opts) { window.__notes.push({ title, ...opts }) }
    close() {}
  }
  window.Notification = RecordingNotification
  Object.defineProperty(document, 'hidden', { get: () => true })
  document.hasFocus = () => false
}

const frame = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`

test.describe('notify', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('the app opens the events stream', async ({ page }) => {
    const stream = page.waitForResponse(r => /\/api\/events(\?|$)/.test(r.url()))
    await page.goto('./')
    const res = await stream
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toMatch(/^text\/event-stream/)
  })

  test('new mail updates the title and shows a notification', async ({ page }) => {
    await page.addInitScript(fakeBrowserNotifications)
    // New mail arrives after the shell has loaded the folder tree, as it
    // would for real; otherwise the tree load is the newer count and wins.
    const treeLoaded = page.waitForResponse(r => /\/api\/folders(\?|$)/.test(r.url()) && r.request().method() === 'GET')
    await page.route(/\/api\/events(\?|$)/, async route => (await treeLoaded, route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: 'retry: 60000\n\n' +
        frame('folder', { path: 'INBOX', total: 4121, unseen: 7 }) +
        frame('new', { folder: 'INBOX', uids: [88231], from: 'Ann Example <ann@example.com>', subject: 'Lunch' })
    })))
    await page.goto('./')
    await expect(page).toHaveTitle(/^\(7\) /)
    await expect.poll(() => page.evaluate(() => window.__notes)).toContainEqual(expect.objectContaining({
      title: messages.newMail.replace('{from}', 'Ann Example <ann@example.com>'),
      body: 'Lunch',
      silent: true
    }))
  })

  // Headless Chromium reports notifications as denied even after
  // grantPermissions, so a stand-in Notification plays the browser here.
  test('the Notifications section under General is on by default and asks the browser', async ({ page }) => {
    await page.addInitScript(() => {
      class AskingNotification {
        static permission = 'default'
        static requestPermission() { AskingNotification.permission = 'granted'; return Promise.resolve('granted') }
        close() {}
      }
      window.Notification = AskingNotification
    })
    // The old address opens General, where the section now lives.
    await page.goto('options/notifications')
    await expect(page).toHaveURL(/\/options\/general$/)
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Notifications' })).toHaveCount(0)
    const box = () => page.getByRole('checkbox', { name: messages.browser })
    await expect(box()).toBeChecked()
    await expect(page.getByText(messages.default)).toBeVisible()
    await page.getByRole('button', { name: messages.allow }).click()
    await expect(page.getByText(messages.granted)).toBeVisible()
    await expect(page.getByRole('button', { name: messages.allow })).toHaveCount(0)

    await box().uncheck()
    await expect(box()).not.toBeChecked()
    await page.reload()
    await expect(box()).not.toBeChecked()
    // Turning it on is a click, so the panel asks the browser too.
    await box().check()
    await expect(box()).toBeChecked()
    await expect(page.getByText(messages.granted)).toBeVisible()
  })
  // Puts INBOX at exactly 1 unseen message, opens it, and checks that the
  // title loses its count. The fake store lives as long as the dev server,
  // so the test puts the flags back.
  test('reading the last unseen message clears the title count', async ({ page }) => {
    const act = async (uids, action) => {
      if (!uids.length) return
      const res = await page.request.post('api/messages/actions', { headers: { 'X-Boomail': '1' }, data: { folder: 'INBOX', uids, action } })
      expect(res.ok(), `${action} ${uids}`).toBe(true)
    }
    const list = await (await page.request.get('api/messages?folder=INBOX&size=500')).json()
    const msgs = list.messages
    expect(msgs.length).toBeGreaterThan(0)
    const wasUnseen = msgs.filter(m => !m.flags.seen).map(m => m.uid)
    const target = msgs[0]
    try {
      await act(msgs.map(m => m.uid), 'seen')
      await act([target.uid], 'unseen')

      // A quiet stream, as when the server's IDLE does not report our own
      // flag change: the title must follow the folder reload alone.
      await page.route(/\/api\/events(\?|$)/, route => route.fulfill({
        status: 200, headers: { 'content-type': 'text/event-stream' }, body: 'retry: 60000\n\n'
      }))
      await page.goto('./?folder=INBOX')
      await expect(page).toHaveTitle(/^\(1\) /)
      const base = (await page.title()).replace(/^\(1\) /, '')

      const read = page.waitForResponse(r => r.url().includes('/api/messages/actions') &&
        r.request().method() === 'POST' && r.request().postDataJSON()?.action === 'seen')
      // Open it from the list, so the title goes straight from "(1) " to none.
      await page.locator(`.message-list .row[data-uid="${target.uid}"] a.subject`).click()
      expect((await read).ok()).toBe(true)
      await expect(page).toHaveTitle(base)
      const seen = await (await page.request.get('api/messages?folder=INBOX&size=500')).json()
      expect(seen.messages.find(m => m.uid === target.uid).flags.seen).toBe(true)
    } finally {
      const seenNow = msgs.map(m => m.uid).filter(u => !wasUnseen.includes(u))
      await act(seenNow, 'seen')
      await act(wasUnseen, 'unseen')
    }
  })
})
