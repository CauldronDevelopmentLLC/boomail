// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  noteRoute, folderOfRoute, lastListFolder, listHref, backToList, resetListOrigin, previousFolder, takeListReload
} from '../lib/return-to-list.js'
import { clearStores } from '../stores/reset.js'

vi.hoisted(() => { globalThis.defineNuxtPlugin ??= def => def })
const { default: plugin } = await import('../plugins/lists.js')

afterEach(() => {
  resetListOrigin()
  window.history.replaceState({}, '')
})

describe('return to the list', () => {
  it('reads the folder of a list or message view route', () => {
    expect(folderOfRoute({ path: '/', query: {} })).toBe('INBOX')
    expect(folderOfRoute({ path: '/', query: { folder: 'Lists.FSB' } })).toBe('Lists.FSB')
    expect(folderOfRoute({ path: '/message', query: { folder: ['Drafts'], uid: '3' } })).toBe('Drafts')
    expect(folderOfRoute({ path: '/compose', query: { folder: 'INBOX', uid: '3' } })).toBe('')
    expect(folderOfRoute({ path: '/options/compose', query: {} })).toBe('')
  })

  it('goes to the given folder, else the last list, else where the browser came from, else INBOX', () => {
    expect(listHref()).toBe('/')
    window.history.replaceState({ back: '/message?folder=Archive&uid=2' }, '')
    expect(previousFolder()).toBe('Archive')
    expect(listHref()).toBe('/?folder=Archive')
    noteRoute({ path: '/', query: { folder: 'Lists.FSB' } })
    noteRoute({ path: '/compose', query: {} })
    expect(lastListFolder()).toBe('Lists.FSB')
    expect(listHref()).toBe('/?folder=Lists.FSB')
    expect(listHref('INBOX.Drafts')).toBe('/?folder=INBOX.Drafts')
    const push = vi.fn()
    expect(takeListReload()).toBe(false)
    backToList({ push }, 'Sent')
    expect(push).toHaveBeenCalledWith('/?folder=Sent')
    // The list page loads fresh, once.
    expect(takeListReload()).toBe(true)
    expect(takeListReload()).toBe(false)
  })

  it('the plugin notes every route and forgets on sign out', () => {
    let hook
    plugin.setup({ $router: { afterEach: fn => { hook = fn } } })
    expect(plugin.name).toBe('core:lists')
    hook({ path: '/message', query: { folder: 'Archive', uid: '1' } })
    expect(lastListFolder()).toBe('Archive')
    clearStores()
    expect(lastListFolder()).toBe('')
  })
})
