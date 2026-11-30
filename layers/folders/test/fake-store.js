// A small in-memory MailStore for the folders tests: only the folder methods.
// Paths use "." like Dovecot with the INBOX. prefix.
import { BoomailError } from '#shared/errors.js'

export const FOLDERS = [
  ['INBOX', 'inbox', 4120, 3, 900000],
  ['INBOX.Drafts', 'drafts', 2, 0, 4000],
  ['INBOX.Sent', 'sent', 800, 0, 120000],
  ['INBOX.Trash', 'trash', 10, 0, 2000],
  ['INBOX.Spam', 'spam', 12, 12, 30000],
  ['INBOX.Lists', null, 0, 0, 0, true],
  ['INBOX.Lists.FSB', null, 40, 4, 50000],
  ['INBOX.Lists.IEEE', null, 20, 1, 20000],
  ['INBOX.Lists.IEEE.Old', null, 5, 0, 1000],
  ['INBOX.Projects', null, 7, 0, 7000]
]

export function createFolderStore(rows = FOLDERS) {
  const d = '.'
  const map = new Map(rows.map(([path, role, total, unseen, size, noSelect = false]) =>
    [path, { role, total, unseen, size, noSelect, subscribed: true }]))
  const calls = []

  const order = paths => {
    const special = ['INBOX', ...[...map].filter(([p, f]) => f.role && p !== 'INBOX').map(([p]) => p)]
    const rest = paths.filter(p => !special.includes(p)).sort()
    return [...special.filter(p => map.has(p)), ...rest]
  }

  const store = {
    calls,
    map,
    async listFolders({ sizes = false } = {}) {
      calls.push(['listFolders', { sizes }])
      const folders = order([...map.keys()]).map(path => {
        const f = map.get(path)
        const i = path.lastIndexOf(d)
        const out = {
          path, name: i < 0 ? path : path.slice(i + 1), parent: i < 0 ? null : path.slice(0, i),
          level: path.split(d).length - 1, role: f.role, total: f.total, unseen: f.unseen,
          subscribed: f.subscribed, noSelect: f.noSelect
        }
        if (sizes) out.size = f.size
        return out
      })
      return { delimiter: d, folders }
    },
    async createFolder(path) {
      calls.push(['createFolder', path])
      if (map.has(path)) throw new BoomailError('FOLDER_EXISTS', 'Exists.')
      map.set(path, { role: null, total: 0, unseen: 0, size: 0, noSelect: false, subscribed: true })
    },
    async renameFolder(path, next) {
      calls.push(['renameFolder', path, next])
      if (!map.has(path)) throw new BoomailError('NOT_FOUND', 'Not found.')
      if (map.has(next)) throw new BoomailError('FOLDER_EXISTS', 'Exists.')
      for (const [p, f] of [...map]) {
        if (p === path || p.startsWith(path + d)) {
          map.delete(p)
          map.set(next + p.slice(path.length), f)
        }
      }
    },
    async deleteFolder(path) {
      calls.push(['deleteFolder', path])
      if (!map.delete(path)) throw new BoomailError('NOT_FOUND', 'Not found.')
    },
    async subscribeFolder(path, subscribed) {
      calls.push(['subscribeFolder', path, subscribed])
      if (!map.has(path)) throw new BoomailError('NOT_FOUND', 'Not found.')
      map.get(path).subscribed = subscribed
    }
  }
  return store
}
