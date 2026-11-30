// Folder tree order (moved from layers/mail/test/list/order.test.js).
import { describe, it, expect } from 'vitest'
import { orderFolders } from '../lib/folder-order.js'

function f(path, role = null, extra = {}) {
  const i = path.lastIndexOf('.')
  return {
    path, name: i >= 0 ? path.slice(i + 1) : path, parent: i >= 0 ? path.slice(0, i) : null,
    level: path.split('.').length - 1, role, total: 1, unseen: 0, subscribed: true, noSelect: false, ...extra
  }
}
const paths = list => list.map(x => x.path)
// What a Move to menu shows: every folder but the current one; stand-ins and groups cannot be picked.
const targets = (list, current) => list.filter(x => x.path !== current).map(x => [x.path, !x.selectable])

describe('orderFolders', () => {
  it('keeps every subfolder of Sent right under it, "Sent Items" included', () => {
    // A flat sort of the full paths puts "INBOX.Sent Items" between
    // INBOX.Sent and INBOX.Sent.2020, which split the Sent subtree.
    const list = [f('INBOX', 'inbox'), f('INBOX.Sent Items'), f('INBOX.Sent.2020'), f('INBOX.Sent', 'sent'), f('INBOX.Sent.2019'), f('Biz')]
    expect(paths(orderFolders(list))).toEqual([
      'INBOX', 'INBOX.Sent', 'INBOX.Sent.2019', 'INBOX.Sent.2020', 'INBOX.Sent Items', 'Biz'
    ])
  })

  it('puts INBOX first, then special folders in a fixed order, each with its subtree, then the rest', () => {
    const list = [
      f('Archive'), f('Spam', 'spam'), f('INBOX.Trash.Old'), f('INBOX.Trash', 'trash'), f('INBOX.Drafts', 'drafts'),
      f('INBOX', 'inbox'), f('INBOX.Sent', 'sent'), f('INBOX.Alpha'), f('Spam.Maybe')
    ]
    expect(paths(orderFolders(list))).toEqual([
      'INBOX', 'INBOX.Drafts', 'INBOX.Sent', 'INBOX.Trash', 'INBOX.Trash.Old', 'INBOX.Alpha',
      'Spam', 'Spam.Maybe', 'Archive'
    ])
  })

  it('orders every special role: Drafts, Sent, Trash, Spam, Junk, Archive', () => {
    const list = [f('X'), f('Ar', 'archive'), f('Ju', 'junk'), f('Sp', 'spam'), f('Tr', 'trash'), f('Se', 'sent'), f('Dr', 'drafts'), f('INBOX', 'inbox')]
    expect(paths(orderFolders(list))).toEqual(['INBOX', 'Dr', 'Se', 'Tr', 'Sp', 'Ju', 'Ar', 'X'])
  })

  it('nests a folder whose parent is missing under a stand-in that cannot be selected', () => {
    const list = [f('INBOX', 'inbox'), f('Zed'), f('Lists.FSB'), f('Lists.IEEE'), f('Old.2010.Jan')]
    const out = orderFolders(list)
    expect(paths(out)).toEqual(['INBOX', 'Lists', 'Lists.FSB', 'Lists.IEEE', 'Old', 'Old.2010', 'Old.2010.Jan', 'Zed'])
    expect(out.find(x => x.path === 'Lists'))
      .toMatchObject({ name: 'Lists', parent: null, level: 0, depth: 0, noSelect: true, placeholder: true, selectable: false })
    expect(out.find(x => x.path === 'Old.2010')).toMatchObject({ parent: 'Old', depth: 1, noSelect: true, selectable: false })
    expect(out.find(x => x.path === 'Old.2010.Jan')).toMatchObject({ depth: 2, level: 2, selectable: true, placeholder: false })
  })

  it('a group folder (noSelect) is listed but not selectable', () => {
    const out = orderFolders([f('INBOX', 'inbox'), f('Lists', null, { noSelect: true }), f('Lists.A')])
    expect(out.map(x => [x.path, x.selectable, x.placeholder])).toEqual([['INBOX', true, false], ['Lists', false, false], ['Lists.A', true, false]])
  })

  it('sorts names numerically and without regard to case', () => {
    const list = [f('INBOX', 'inbox'), f('a.10'), f('a.2'), f('a'), f('banana'), f('Apple'), f('cherry'), f('Banana2')]
    expect(paths(orderFolders(list))).toEqual(['INBOX', 'a', 'a.2', 'a.10', 'Apple', 'banana', 'Banana2', 'cherry'])
  })

  it('works with another delimiter and fixes levels', () => {
    const list = [
      { ...f('INBOX', 'inbox') },
      { ...f('x'), path: 'Work/Sub', name: 'Sub', parent: 'Work', level: 7 },
      { ...f('x'), path: 'Work', name: 'Work', parent: null, level: 3 }
    ]
    const out = orderFolders(list, { delimiter: '/' })
    expect(out.map(x => [x.path, x.level, x.depth])).toEqual([['INBOX', 0, 0], ['Work', 0, 0], ['Work/Sub', 1, 1]])
    // A stand-in from a path with another delimiter.
    const missing = orderFolders([{ ...f('x'), path: 'A/B/C', name: 'C', parent: undefined }], { delimiter: '/' })
    expect(missing.map(x => [x.path, x.name, x.depth, x.selectable])).toEqual([['A', 'A', 0, false], ['A/B', 'B', 1, false], ['A/B/C', 'C', 2, true]])
  })

  it('a Move to list in the same order skips the current folder', () => {
    const list = orderFolders([f('INBOX', 'inbox'), f('INBOX.Sent Items'), f('INBOX.Sent.2020'), f('INBOX.Sent', 'sent')])
    expect(targets(list, 'INBOX').map(([p]) => p)).toEqual(['INBOX.Sent', 'INBOX.Sent.2020', 'INBOX.Sent Items'])
  })

  it('shows only subscribed folders when asked, and INBOX always', () => {
    const list = [
      f('INBOX', 'inbox', { subscribed: false }), f('Biz'), f('Old', null, { subscribed: false }),
      f('Projects', null, { subscribed: false }), f('Projects.Live'), f('Projects.Dead', null, { subscribed: false })
    ]
    expect(paths(orderFolders(list))).toEqual(['INBOX', 'Biz', 'Old', 'Projects', 'Projects.Dead', 'Projects.Live'])
    const out = orderFolders(list, { subscribedOnly: true })
    // Old is hidden; Projects shows only as the stand-in parent of its subscribed child.
    expect(paths(out)).toEqual(['INBOX', 'Biz', 'Projects', 'Projects.Live'])
    expect(out.find(x => x.path === 'Projects')).toMatchObject({ name: 'Projects', noSelect: true, placeholder: true, level: 0 })
    expect(out.find(x => x.path === 'Projects.Live')).toMatchObject({ level: 1, noSelect: false })
    expect(targets(out, 'INBOX')).toEqual([['Biz', false], ['Projects', true], ['Projects.Live', false]])
  })

  it('keep shows chosen unsubscribed folders (for example the ones filter rules use)', () => {
    const list = [f('INBOX', 'inbox'), f('Old', null, { subscribed: false }), f('Gone', null, { subscribed: false })]
    expect(paths(orderFolders(list, { subscribedOnly: true, keep: ['Old'] }))).toEqual(['INBOX', 'Old'])
  })

  it('accepts the old call orderFolders(folders, delimiter, options)', () => {
    const list = [{ ...f('x'), path: 'W/S', name: 'S', parent: 'W' }, { ...f('x'), path: 'W', name: 'W', parent: null, subscribed: false }]
    expect(orderFolders(list, '/', { subscribedOnly: true }).map(x => [x.path, x.placeholder])).toEqual([['W', true], ['W/S', false]])
  })

  it('does not change its input', () => {
    const list = [f('INBOX', 'inbox'), f('B.C', null, { level: 9 })]
    const copy = structuredClone(list)
    orderFolders(list)
    expect(list).toEqual(copy)
    expect(orderFolders()).toEqual([])
  })
})
