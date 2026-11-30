// Contract tests for the folders routes: requests and responses are checked
// against shared/api/folders.js by callRoute.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { callRoute, setServerStubs } from '#test/contract.js'
import { create, update, remove } from '#shared/api/folders.js'
import { routeFile } from '#shared/api/index.js'
import { BoomailError } from '#shared/errors.js'
import { defaultPrefs } from '#shared/prefs/index.js'
import { movePaths } from '../server/lib/folders.js'
import { createFolderStore } from './fake-store.js'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// test/setup.js puts core's real helpers on globalThis once core has them.
// defineApiRoute runs when a route module loads, so set the stubs first and
// load the routes after; later setServerStubs() calls swap the adapters.
setServerStubs()
const { default: createRoute } = await import('../server/api/folders.post.js')
const { default: updateRoute } = await import('../server/api/folders.patch.js')
const { default: removeRoute } = await import('../server/api/folders.delete.js')

let store
beforeEach(() => {
  store = createFolderStore()
  setServerStubs({ mailStore: store })
})

const changes = () => store.calls.filter(c => c[0] !== 'listFolders')

describe('route files', () => {
  it('sit where routeFile() says', () => {
    for (const e of [create, update, remove]) {
      expect(e.layer).toBe('folders')
      expect(existsSync(fileURLToPath(new URL(`../${routeFile(e)}`, import.meta.url)))).toBe(true)
    }
  })
})

describe('POST /api/folders', () => {
  it('creates a folder under a parent', async () => {
    const res = await callRoute(create, createRoute, { body: { parent: 'INBOX.Lists', name: 'Boo' } })
    expect(res.status).toBe(200)
    expect(res.body.folder).toMatchObject({ path: 'INBOX.Lists.Boo', name: 'Boo', parent: 'INBOX.Lists', level: 2, role: null })
    expect(changes()).toEqual([['createFolder', 'INBOX.Lists.Boo']])
  })

  it('creates a top level folder and trims the name', async () => {
    const res = await callRoute(create, createRoute, { body: { parent: null, name: '  Top ' } })
    expect(res.body.folder.path).toBe('Top')
  })

  it('rejects a name with the delimiter', async () => {
    const res = await callRoute(create, createRoute, { body: { parent: 'INBOX', name: 'a.b' } })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'name' })
    expect(changes()).toEqual([])
  })

  it('rejects a blank name', async () => {
    const res = await callRoute(create, createRoute, { body: { parent: 'INBOX', name: '   ' } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'name' })
  })

  it('rejects a folder that exists, INBOX in any case too', async () => {
    let res = await callRoute(create, createRoute, { body: { parent: 'INBOX', name: 'Sent' } })
    expect(res.status).toBe(409)
    expect(res.body.error).toMatchObject({ code: 'FOLDER_EXISTS', field: 'name' })
    res = await callRoute(create, createRoute, { body: { parent: null, name: 'inbox' } })
    expect(res.body.error.code).toBe('FOLDER_EXISTS')
  })

  it('rejects a missing parent', async () => {
    const res = await callRoute(create, createRoute, { body: { parent: 'INBOX.Nope', name: 'x' } })
    expect(res.status).toBe(404)
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', field: 'parent' })
  })

  it('needs the X-Boomail header and a session', async () => {
    let res = await callRoute(create, createRoute, { body: { parent: null, name: 'x' }, headers: { 'x-boomail': '0' } })
    expect(res.body.error.code).toBe('CSRF')
    res = await callRoute(create, createRoute, { body: { parent: null, name: 'x' }, session: null })
    expect(res.body.error.code).toBe('AUTH_REQUIRED')
    expect(changes()).toEqual([])
  })

  it('passes a store error through', async () => {
    store.createFolder = async () => { throw new BoomailError('MAIL_SERVER', 'IMAP failed.') }
    setServerStubs({ mailStore: store })
    const res = await callRoute(create, createRoute, { body: { parent: null, name: 'x' } })
    expect(res.status).toBe(502)
  })
})

describe('PATCH /api/folders', () => {
  it('renames a folder with its subfolders', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Lists.IEEE', name: 'Ieee' } })
    expect(res.body.folder).toMatchObject({ path: 'INBOX.Lists.Ieee', name: 'Ieee' })
    expect(store.map.has('INBOX.Lists.Ieee.Old')).toBe(true)
    expect(changes()).toEqual([['renameFolder', 'INBOX.Lists.IEEE', 'INBOX.Lists.Ieee']])
  })

  it('moves a folder to another parent', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', parent: 'INBOX.Lists' } })
    expect(res.body.folder.path).toBe('INBOX.Lists.Projects')
  })

  it('moves a folder to the top level', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', parent: null } })
    expect(res.body.folder).toMatchObject({ path: 'Projects', parent: null, level: 0 })
  })

  it('does nothing when the name and parent are the same', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', name: 'Projects', parent: 'INBOX' } })
    expect(res.status).toBe(200)
    expect(changes()).toEqual([])
  })

  it('refuses to rename a special folder or one that holds a special folder', async () => {
    let res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Sent', name: 'Outbox' } })
    expect(res.status).toBe(403)
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', field: 'path' })
    res = await callRoute(update, updateRoute, { body: { path: 'INBOX', name: 'Box' } })
    expect(res.body.error.code).toBe('FORBIDDEN')
    expect(changes()).toEqual([])
  })

  it('refuses to move a folder into itself or its subfolder', async () => {
    let res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Lists', parent: 'INBOX.Lists' } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'parent' })
    res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Lists', parent: 'INBOX.Lists.IEEE' } })
    expect(res.body.error).toMatchObject({ code: 'BAD_REQUEST', field: 'parent' })
  })

  it('refuses a name that is taken', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', name: 'Lists' } })
    expect(res.body.error).toMatchObject({ code: 'FOLDER_EXISTS', field: 'name' })
  })

  it('returns NOT_FOUND for a missing folder', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Gone', subscribed: false } })
    expect(res.status).toBe(404)
    expect(res.body.error.field).toBe('path')
  })

  it('subscribes and unsubscribes', async () => {
    let res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', subscribed: false } })
    expect(res.body.folder.subscribed).toBe(false)
    res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', subscribed: true } })
    expect(res.body.folder.subscribed).toBe(true)
    expect(changes()).toEqual([['subscribeFolder', 'INBOX.Projects', false], ['subscribeFolder', 'INBOX.Projects', true]])
  })

  it('subscribes special folders but keeps INBOX subscribed', async () => {
    let res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Spam', subscribed: false } })
    expect(res.body.folder.subscribed).toBe(false)
    res = await callRoute(update, updateRoute, { body: { path: 'INBOX', subscribed: false } })
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', field: 'subscribed' })
  })

  it('renames and unsubscribes in one request', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', name: 'Work', subscribed: false } })
    expect(res.body.folder).toMatchObject({ path: 'INBOX.Work', subscribed: false })
  })

  it('rejects a body with unknown fields', async () => {
    const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', color: 'red' }, raw: true })
    expect(res.status).toBe(400)
  })
})

describe('DELETE /api/folders', () => {
  it('deletes a folder and returns 204', async () => {
    const res = await callRoute(remove, removeRoute, { query: { path: 'INBOX.Projects' } })
    expect(res.status).toBe(204)
    expect(store.map.has('INBOX.Projects')).toBe(false)
  })

  it('deletes subfolders first, deepest first', async () => {
    await callRoute(remove, removeRoute, { query: { path: 'INBOX.Lists' } })
    expect(changes()).toEqual([
      ['deleteFolder', 'INBOX.Lists.IEEE.Old'],
      ['deleteFolder', 'INBOX.Lists.FSB'],
      ['deleteFolder', 'INBOX.Lists.IEEE'],
      ['deleteFolder', 'INBOX.Lists']
    ])
  })

  it('refuses special folders and their parents', async () => {
    let res = await callRoute(remove, removeRoute, { query: { path: 'INBOX.Trash' } })
    expect(res.status).toBe(403)
    res = await callRoute(remove, removeRoute, { query: { path: 'INBOX' } })
    expect(res.status).toBe(403)
    expect(changes()).toEqual([])
  })

  it('returns NOT_FOUND for a missing folder', async () => {
    const res = await callRoute(remove, removeRoute, { query: { path: 'INBOX.Gone' } })
    expect(res.status).toBe(404)
  })
})

describe('folder display prefs follow folder changes', () => {
  let stubs
  beforeEach(() => {
    const prefs = defaultPrefs()
    prefs.list.threadFolders = ['INBOX', 'INBOX.Lists.IEEE', 'INBOX.Lists.IEEE.Old', 'INBOX.ListsOld']
    prefs.list.columns = ['flags', 'from', 'subject']
    prefs.folders.collapsed = ['INBOX.Lists', 'INBOX.Lists.IEEE']
    prefs.folders.unseenNotify = 'inbox'
    stubs = setServerStubs({ mailStore: store, prefs })
  })

  it('renames paths, subfolders included, and keeps the rest', async () => {
    await callRoute(update, updateRoute, { body: { path: 'INBOX.Lists.IEEE', name: 'Ieee' } })
    expect(stubs.prefs.list.threadFolders).toEqual(['INBOX', 'INBOX.Lists.Ieee', 'INBOX.Lists.Ieee.Old', 'INBOX.ListsOld'])
    expect(stubs.prefs.list.columns).toEqual(['flags', 'from', 'subject'])
    expect(stubs.prefs.folders).toEqual({ collapsed: ['INBOX.Lists', 'INBOX.Lists.Ieee'], unseenNotify: 'inbox', unseenType: 'unseen' })
  })

  it('moves paths with the folder', async () => {
    await callRoute(update, updateRoute, { body: { path: 'INBOX.Lists', parent: null } })
    expect(stubs.prefs.list.threadFolders).toEqual(['INBOX', 'Lists.IEEE', 'Lists.IEEE.Old', 'INBOX.ListsOld'])
    expect(stubs.prefs.folders.collapsed).toEqual(['Lists', 'Lists.IEEE'])
  })

  it('removes the paths of a deleted folder and its subfolders', async () => {
    await callRoute(remove, removeRoute, { query: { path: 'INBOX.Lists' } })
    expect(stubs.prefs.list.threadFolders).toEqual(['INBOX', 'INBOX.ListsOld'])
    expect(stubs.prefs.folders.collapsed).toEqual([])
    expect(stubs.prefs.folders.unseenNotify).toBe('inbox')
  })

  it('leaves prefs alone for a subscribe or a folder not in them', async () => {
    const before = structuredClone({ list: stubs.prefs.list, folders: stubs.prefs.folders })
    await callRoute(update, updateRoute, { body: { path: 'INBOX.Lists.FSB', subscribed: false } })
    await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', name: 'Work' } })
    await callRoute(remove, removeRoute, { query: { path: 'INBOX.Work' } })
    expect({ list: stubs.prefs.list, folders: stubs.prefs.folders }).toEqual(before)
  })

  it('still succeeds when the prefs write fails', async () => {
    const real = globalThis.usePrefs
    globalThis.usePrefs = () => ({ get: () => { throw new Error('disk full') }, set: async () => {} })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await callRoute(update, updateRoute, { body: { path: 'INBOX.Projects', name: 'Work' } })
      expect(res.body.folder.path).toBe('INBOX.Work')
      expect(err).toHaveBeenCalled()
    } finally {
      globalThis.usePrefs = real
    }
  })
})

describe('movePaths', () => {
  it('renames, drops, and does not touch look-alike paths', () => {
    expect(movePaths(['A', 'A.b', 'AB', 'C'], 'A', 'X', '.')).toEqual(['X', 'X.b', 'AB', 'C'])
    expect(movePaths(['A', 'A.b', 'AB'], 'A', null, '.')).toEqual(['AB'])
  })
})
