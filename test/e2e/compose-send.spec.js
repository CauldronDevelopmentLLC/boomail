// Compose: attachments, draft save and send, on the fake backends.
// Signs in as the fake user test@example.com (test/fixtures/mail/config.json),
// which owns only its login address.
import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

const signIn = page => login(page)

async function openCompose(page, subject = 'Drawings for the mount') {
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await page.goto('./compose?mode=new')
  await expect(send).toBeVisible()
  await page.getByLabel('To', { exact: true }).fill('Ann Example <ann@example.com>')
  await page.getByLabel('Subject', { exact: true }).fill(subject)
  await page.getByLabel('Message', { exact: true }).fill('Hi Ann,\n\nThe drawings are attached.\n')
}

const file = (name, size, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.alloc(size, 65) })

test('uploads many files, saves a draft, continues it from Drafts and sends', async ({ page }) => {
  await signIn(page)
  const subject = `Drawings for the mount ${Date.now()}`
  await openCompose(page, subject)

  await page.locator('.attachments-panel input[type="file"]').setInputFiles([
    file('signed-po-4471.pdf', 340 * 1024, 'application/pdf'),
    file('site-photo-1.jpg', 300 * 1024, 'image/jpeg'),
    file('cad-files.zip', 900 * 1024, 'application/zip')
  ])
  for (const name of ['signed-po-4471.pdf', 'site-photo-1.jpg', 'cad-files.zip']) {
    await expect(page.locator('.attachments-panel').getByText(name)).toBeVisible()
  }
  await expect(page.locator('.attachments-panel .size')).toContainText('of 40 MB')
  await expect(page.locator('.send-bar .status')).not.toContainText('Uploading')

  // Remove one file.
  await page.getByRole('button', { name: 'Remove cad-files.zip' }).click()
  await expect(page.locator('.attachments-panel').getByText('cad-files.zip')).toHaveCount(0)

  // Save draft goes back to the list; compose was opened straight from its
  // URL, so that is INBOX's list.
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved.', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/boomail\/(\?folder=INBOX)?$/)
  await expect(page.locator('.message-list')).toBeVisible()

  // Continue it from the Drafts list.
  await page.goto('./?folder=INBOX.Drafts')
  await page.getByRole('link', { name: subject }).click()
  await expect(page).toHaveURL(/\/compose\?mode=draft/)
  for (const name of ['signed-po-4471.pdf', 'site-photo-1.jpg']) {
    await expect(page.locator('.attachments-panel').getByText(name)).toBeVisible()
  }

  const sent = page.waitForResponse(r => r.url().endsWith('/api/send') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const res = await sent
  expect(res.status()).toBe(200)
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()
  // A draft reopened from Drafts goes back to the Drafts list.
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX\.Drafts$/)
  await expect(page.locator('.message-list')).toBeVisible()
  expect(await draftSubjects(page)).not.toContain(subject)
})

test('Send goes back to the list the user came from', async ({ page }) => {
  await signIn(page)
  await page.goto('./?folder=INBOX.Sent')
  await expect(page.locator('.message-list')).toBeVisible()
  await page.getByRole('link', { name: 'Compose' }).first().click()
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeVisible()
  await page.getByLabel('To', { exact: true }).fill('ann@example.com')
  await page.getByLabel('Subject', { exact: true }).fill('From the Sent list')
  await page.getByLabel('Message', { exact: true }).fill('Hi.\n')
  await send.click()
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX\.Sent$/)
  await expect(page.locator('.message-list')).toBeVisible()
})

test('Edit as new reopens a sent message as a new one and keeps the original', async ({ page }) => {
  await signIn(page)
  const subject = `Edit me again ${Date.now()}`
  await openCompose(page, subject)
  await page.locator('.attachments-panel input[type="file"]').setInputFiles([file('notes.txt', 1024, 'text/plain')])
  await expect(page.locator('.attachments-panel').getByText('notes.txt')).toBeVisible()
  await expect(page.locator('.send-bar .status')).not.toContainText('Uploading')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()

  // Not offered outside Sent.
  const inbox = (await (await page.request.get('api/messages?folder=INBOX&size=500')).json()).messages[0]
  await page.goto(`./message?folder=INBOX&uid=${inbox.uid}`)
  const toolbar = page.locator('.reader-pane').getByRole('toolbar')
  await expect(toolbar.getByRole('button', { name: 'Reply', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Edit as new' })).toHaveCount(0)

  const list = async () => (await (await page.request.get('api/messages?folder=INBOX.Sent&size=500')).json()).messages
  const m = (await list()).find(x => x.subject === subject)
  await page.goto(`./message?folder=INBOX.Sent&uid=${m.uid}`)
  await toolbar.getByRole('button', { name: 'Edit as new' }).click()
  await expect(page).toHaveURL(/\/compose\?mode=edit-as-new/)
  await expect(page.getByRole('heading', { name: 'Edit as new' })).toBeVisible()
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('Ann Example <ann@example.com>')
  await expect(page.getByLabel('Subject', { exact: true })).toHaveValue(subject)
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(/^Hi Ann,\n\nThe drawings are attached\./)
  await expect(page.locator('.attachments-panel').getByText('notes.txt')).toBeVisible()

  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()
  // The original stays in Sent next to the new copy.
  expect((await list()).filter(x => x.subject === subject)).toHaveLength(2)
})

test('Send after Reply goes to the list of the message answered', async ({ page }) => {
  await signIn(page)
  const res = await page.request.get('api/messages?folder=INBOX&size=500')
  // A message no other spec checks: replying marks it answered (search.spec
  // expects "Photo", the newest, to have no A marker).
  const m = (await res.json()).messages.find(x => x.subject === 'Sale ends today')
  await page.goto(`./message?folder=INBOX&uid=${m.uid}`)
  await page.locator('.reader-pane').getByRole('toolbar').getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(page).toHaveURL(/\/compose\?mode=reply/)
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await expect(page.getByLabel('Message', { exact: true })).not.toHaveValue('')
  await send.click()
  await expect(page.getByText('Message sent.', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX$/)
  await expect(page.locator('.message-list')).toBeVisible()
})

test('does not upload a file that would pass the 40 MB limit', async ({ page }) => {
  await signIn(page)
  await openCompose(page)
  const uploads = []
  page.on('request', r => { if (r.url().endsWith('/api/attachments') && r.method() === 'POST') uploads.push(r) })
  await page.locator('.attachments-panel input[type="file"]').setInputFiles([
    file('small.bin', 100 * 1024), file('big.bin', 30 * 1024 * 1024)
  ])
  await expect(page.locator('.attachments-panel').getByText('This file does not fit in the 40 MB limit.')).toBeVisible()
  await expect(page.locator('.send-bar .status')).not.toContainText('Uploading')
  expect(uploads).toHaveLength(1)
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
})

test('says which From address the mail server refused', async ({ page }) => {
  await signIn(page)
  // Make an address the fake login does not own the default From. The fake
  // Submitter refuses it the way Postfix's reject_sender_login_mismatch does.
  const api = { headers: { 'X-Boomail': '1' } }
  const prefs = await (await page.request.get('api/prefs')).json()
  const refused = 'notmine@example.com'
  const put = data => page.request.put('api/prefs', { ...api, data })
  expect((await put({ ...prefs, identities: { addresses: [{ email: refused, name: 'Test', signature: '', replyTo: '', default: true }] } })).ok()).toBe(true)
  try {
    await openCompose(page)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const alert = page.locator('.send-bar [role="alert"]')
    await expect(alert).toContainText('Not sent.')
    await expect(alert).toContainText(refused)
    await expect(alert).toContainText('553 5.7.1')
    await expect(page).toHaveURL(/\/compose/)
  } finally {
    await put(prefs)
  }
})

test('names a recipient the mail server refused', async ({ page }) => {
  await signIn(page)
  await openCompose(page)
  await page.getByLabel('Cc', { exact: true }).fill('nobody@refused.example')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const alert = page.locator('.send-bar [role="alert"]')
  await expect(alert).toContainText('nobody@refused.example')
  await expect(alert).toContainText('Not sent.')
  await expect(page).toHaveURL(/\/compose/)
})

// Drafts: the subjects in INBOX.Drafts, read through the API.
async function draftSubjects(page) {
  const res = await page.request.get('api/messages?folder=INBOX.Drafts&size=500')
  expect(res.ok()).toBe(true)
  return (await res.json()).messages.map(m => m.subject)
}

async function discardAndConfirm(page) {
  await page.locator('.send-bar').getByRole('button', { name: 'Discard', exact: true }).click()
  const dialog = page.getByRole('dialog')
  // The text comes from compose.discardText (W1's messages.js).
  await expect(dialog).toContainText('saved draft')
  await dialog.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page).not.toHaveURL(/\/compose/)
}

// The Drafts list after a reload of the mail view.
async function expectGoneFromDraftsList(page, subject) {
  await page.goto('./?folder=INBOX.Drafts')
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(subject, { exact: true })).toHaveCount(0)
}

test('discarding a draft reopened from Drafts deletes it and goes back to the Drafts list', async ({ page }) => {
  await signIn(page)
  // A draft of this user's own, saved through the API, so other specs keep
  // their fixture drafts.
  const subject = `Reopened draft ${Date.now()}`
  const saved = await page.request.put('api/drafts/e2e-reopen', {
    headers: { 'X-Boomail': '1' },
    data: {
      from: 'test@example.com', to: 'ann@example.com', cc: '', bcc: '', subject, body: 'Draft text.\n',
      attachments: [], priority: 'normal', requestMdn: false, inReplyTo: null, references: [], source: null
    }
  })
  expect(saved.ok()).toBe(true)
  expect(await draftSubjects(page)).toContain(subject)

  await page.goto('./?folder=INBOX.Drafts')
  await page.getByRole('link', { name: subject }).click()
  await expect(page.getByLabel('Subject', { exact: true })).toHaveValue(subject)
  await discardAndConfirm(page)
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX\.Drafts$/)
  await expect(page.locator('.message-list')).toBeVisible()
  await expect(page.getByText(subject, { exact: true })).toHaveCount(0)

  expect(await draftSubjects(page)).not.toContain(subject)
  await expectGoneFromDraftsList(page, subject)
})

test('Discard after Reply goes to the list of the message answered, not the message', async ({ page }) => {
  await signIn(page)
  const res = await page.request.get('api/messages?folder=INBOX&size=500')
  // A message no other spec checks: replying marks it answered (search.spec
  // expects "Photo", the newest, to have no A marker).
  const m = (await res.json()).messages.find(x => x.subject === 'Sale ends today')
  await page.goto(`./message?folder=INBOX&uid=${m.uid}`)
  await page.locator('.reader-pane').getByRole('toolbar').getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(page).toHaveURL(/\/compose\?mode=reply/)
  await expect(page.getByLabel('Message', { exact: true })).not.toHaveValue('')
  await discardAndConfirm(page)
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX$/)
  await expect(page.locator('.message-list')).toBeVisible()
})

test('Save draft of a new message goes back to the list the user came from', async ({ page }) => {
  await signIn(page)
  const subject = `From the Sent list ${Date.now()}`
  await page.goto('./?folder=INBOX.Sent')
  await expect(page.locator('.message-list')).toBeVisible()
  await page.getByRole('link', { name: 'Compose' }).first().click()
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await page.getByLabel('Subject', { exact: true }).fill(subject)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX\.Sent$/)
  // Clean up: discard it from Drafts.
  await page.goto('./?folder=INBOX.Drafts')
  await page.getByRole('link', { name: subject }).click()
  await discardAndConfirm(page)
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX\.Drafts$/)
  expect(await draftSubjects(page)).not.toContain(subject)
})

test('saving twice and then discarding leaves no copies', async ({ page }) => {
  await signIn(page)
  const subject = `Two saves ${Date.now()}`
  await openCompose(page, subject)

  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).not.toHaveURL(/\/compose/)
  await page.goto('./?folder=INBOX.Drafts')
  await page.getByRole('link', { name: subject }).click()
  await expect(page.getByLabel('Subject', { exact: true })).toHaveValue(subject)
  await page.getByLabel('Message', { exact: true }).fill('A second version.\n')
  const second = page.waitForResponse(r => /\/api\/drafts\//.test(r.url()) && r.request().method() === 'PUT')
  await page.getByRole('button', { name: 'Save draft' }).click()
  expect((await second).ok()).toBe(true)
  await expect(page).toHaveURL(/\/boomail\/\?folder=INBOX\.Drafts$/)
  expect((await draftSubjects(page)).filter(s => s === subject)).toHaveLength(1)

  await page.getByRole('link', { name: subject }).click()
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue(/A second version\./)
  await discardAndConfirm(page)
  expect((await draftSubjects(page)).filter(s => s === subject)).toHaveLength(0)
  await expectGoneFromDraftsList(page, subject)
})
