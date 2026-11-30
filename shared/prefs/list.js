// Prefs section "list": message list columns, sort and threaded folders
// (layer mail; the options layer's columns panel edits columns).

import * as s from '../schema.js'
import { folderPath, sortField, sortDir } from '../api/common.js'

export const SECTION = 'list'
export const OWNER = 'mail'

export const COLUMNS = Object.freeze(['flags', 'from', 'to', 'date', 'subject', 'size', 'priority'])

export const schema = s.object({
  columns: s.optional(s.array(s.oneOf(COLUMNS), { min: 1, max: COLUMNS.length }), ['flags', 'from', 'date', 'subject', 'size']),
  sort: s.optional(s.object({ field: sortField, dir: sortDir }), { field: 'arrival', dir: 'desc' }),
  threadFolders: s.optional(s.array(folderPath, { max: 1000 }), [])
})
export const defaults = () => s.check(schema, {}).value
