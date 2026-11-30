// The Move dropdown options. The tree order itself is core's
// (layers/core/lib/folder-order.js) and tested there.
import { describe, it, expect } from 'vitest'
import { orderFolders } from '#layers/core/lib/folder-order.js'
import { targetOptions } from '../../lib/list/format.js'

function f(path, role = null, extra = {}) {
  const i = path.lastIndexOf('.')
  return {
    path, name: i >= 0 ? path.slice(i + 1) : path, parent: i >= 0 ? path.slice(0, i) : null,
    level: path.split('.').length - 1, role, total: 1, unseen: 0, subscribed: true, noSelect: false, ...extra
  }
}

describe('targetOptions', () => {
  it('follows the tree order, leaves out the current folder and indents by depth', () => {
    const list = orderFolders([f('INBOX', 'inbox'), f('INBOX.Sent Items'), f('INBOX.Sent.2020'), f('INBOX.Sent', 'sent')])
    const opts = targetOptions(list, 'INBOX')
    expect(opts.map(o => o.value)).toEqual(['INBOX.Sent', 'INBOX.Sent.2020', 'INBOX.Sent Items'])
    const sp = n => '\u00a0'.repeat(n)
    expect(opts.map(o => o.label)).toEqual([sp(2) + 'Sent', sp(4) + '2020', sp(2) + 'Sent Items'])
  })

  it('shows group folders and stand-in parents but they cannot be picked', () => {
    const list = orderFolders([
      f('INBOX', 'inbox'), f('Biz'), f('Lists', null, { noSelect: true }), f('Lists.FSB'),
      f('Projects', null, { subscribed: false }), f('Projects.Live')
    ], { subscribedOnly: true })
    expect(targetOptions(list, 'INBOX').map(o => [o.value, o.disabled])).toEqual([
      ['Biz', false], ['Lists', true], ['Lists.FSB', false], ['Projects', true], ['Projects.Live', false]
    ])
  })
})
