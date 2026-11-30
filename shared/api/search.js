// Search (layer search). IMAP UID SEARCH CHARSET UTF-8.

import * as s from '../schema.js'
import { endpoint, folderPath } from './common.js'
import { page, summary } from './mail.js'

export const WHERE = Object.freeze(['from', 'to', 'cc', 'subject', 'body', 'all'])

export const search = endpoint({
  id: 'search.search', method: 'GET', path: '/api/search', layer: 'search',
  doc: 'Search one folder. Results come newest first, as a message list page.',
  query: s.object({
    folder: folderPath,
    q: s.string({ min: 1, max: 1000 }),
    where: s.optional(s.oneOf(WHERE), 'all'),
    // The list quick filter on the results: Subject, From or To also contains it.
    filter: s.optional(s.string({ max: 1000 }), ''),
    // Search again instead of using the matches kept for a minute (after a move or delete).
    fresh: s.optional(s.boolean({ coerce: true }), false),
    page: s.optional(s.number({ int: true, min: 1, coerce: true }), 1),
    size: s.optional(s.number({ int: true, min: 10, max: 1000, coerce: true }), 50)
  }),
  response: page
})

// A row of an all-folders search: a list row plus the folder it is in.
export const hit = s.object({ ...summary.shape, folder: folderPath })

export const all = endpoint({
  id: 'search.all', method: 'GET', path: '/api/search/all', layer: 'search',
  doc: 'Search every subscribed folder that holds mail, as SquirrelMail did. Results come grouped by folder in tree ' +
    'order, newest first within each folder. failed lists folders that could not be searched.',
  query: s.object({
    q: s.string({ min: 1, max: 1000 }),
    where: s.optional(s.oneOf(WHERE), 'all'),
    // The list quick filter on the results: Subject, From or To also contains it.
    filter: s.optional(s.string({ max: 1000 }), ''),
    // Search again instead of using the matches kept for a minute (after a move or delete).
    fresh: s.optional(s.boolean({ coerce: true }), false),
    page: s.optional(s.number({ int: true, min: 1, coerce: true }), 1),
    size: s.optional(s.number({ int: true, min: 10, max: 1000, coerce: true }), 50)
  }),
  response: s.object({
    total: s.number({ int: true, min: 0 }),
    page: s.number({ int: true, min: 1 }),
    size: s.number({ int: true, min: 1 }),
    folders: s.number({ int: true, min: 0 }), // how many folders were searched
    failed: s.array(folderPath),
    messages: s.array(hit)
  })
})

// A row of the correspondence view: incoming is false when the user sent it.
export const withHit = s.object({ ...hit.shape, incoming: s.boolean() })

export const withWho = endpoint({
  id: 'search.with', method: 'GET', path: '/api/search/with', layer: 'search',
  doc: 'All mail with one address or domain (who: an address, @domain or domain; the domain is matched exactly), ' +
    'sent and received, from every folder All folders covers, newest first. limited: more than 5,000 matched and only the newest are listed.',
  query: s.object({
    who: s.string({ min: 1, max: 320 }),
    fresh: s.optional(s.boolean({ coerce: true }), false),
    page: s.optional(s.number({ int: true, min: 1, coerce: true }), 1),
    size: s.optional(s.number({ int: true, min: 10, max: 1000, coerce: true }), 50)
  }),
  response: s.object({
    who: s.string({ max: 320 }), // normalised: the address, or @domain
    total: s.number({ int: true, min: 0 }),
    page: s.number({ int: true, min: 1 }),
    size: s.number({ int: true, min: 1 }),
    folders: s.number({ int: true, min: 0 }),
    failed: s.array(folderPath),
    limited: s.boolean(),
    messages: s.array(withHit)
  })
})
