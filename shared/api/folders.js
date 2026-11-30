// Folders. GET is in core, because the mail view, the folders page, search
// and the filter editor all need the tree. Create, rename, delete and
// subscribe are in the folders layer.

import * as s from '../schema.js'
import { endpoint, folderPath, folderRole } from './common.js'

// The tree is a flat list in display order: special folders first, then the
// rest by name, each parent before its children.
export const folder = s.object({
  path: folderPath, // full IMAP path, for example "INBOX.Lists.FSB"
  name: s.string({ min: 1, max: 1000 }), // last path segment, decoded
  parent: s.nullable(folderPath),
  level: s.number({ int: true, min: 0, max: 100 }),
  role: s.nullable(folderRole),
  total: s.number({ int: true, min: 0 }),
  unseen: s.number({ int: true, min: 0 }),
  size: s.optional(s.number({ int: true, min: 0 })), // bytes; only with sizes=1
  subscribed: s.boolean(),
  noSelect: s.boolean() // a group folder such as Lists that holds no mail
})

export const tree = s.object({
  delimiter: s.string({ min: 1, max: 1 }),
  folders: s.array(folder)
})

export const list = endpoint({
  id: 'folders.list', method: 'GET', path: '/api/folders', layer: 'core',
  doc: 'Folder tree with total, unseen and special role. Sizes on request.',
  query: s.object({ sizes: s.optional(s.boolean({ coerce: true }), false) }),
  response: tree
})

const name = s.string({ min: 1, max: 200, pattern: /^[^\r\n\0]+$/ })

export const create = endpoint({
  id: 'folders.create', method: 'POST', path: '/api/folders', layer: 'folders',
  doc: 'Create a folder. The name must not contain the delimiter.',
  body: s.object({ parent: s.nullable(folderPath), name }),
  response: s.object({ folder })
})

export const update = endpoint({
  id: 'folders.update', method: 'PATCH', path: '/api/folders', layer: 'folders',
  doc: 'Rename or move a folder (name, parent), or subscribe or unsubscribe it. Special folders cannot be renamed.',
  body: s.object({
    path: folderPath,
    name: s.optional(name),
    parent: s.optional(s.nullable(folderPath)),
    subscribed: s.optional(s.boolean())
  }),
  response: s.object({ folder })
})

export const remove = endpoint({
  id: 'folders.remove', method: 'DELETE', path: '/api/folders', layer: 'folders',
  doc: 'Delete a folder. Special folders cannot be deleted. Returns 204.',
  query: s.object({ path: folderPath }),
  responseType: 'none'
})
