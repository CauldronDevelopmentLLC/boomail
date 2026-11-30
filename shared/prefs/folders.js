// Prefs section "folders": collapsed tree nodes and unseen counts
// (layer mail; the options layer's folders panel edits unseenNotify and unseenType).
// unseenNotify: which folders show unseen counts. unseenType: "unseen" shows
// the unseen count only, "both" shows unseen and total.

import * as s from '../schema.js'
import { folderPath } from '../api/common.js'

export const SECTION = 'folders'
export const OWNER = 'mail'

export const schema = s.object({
  collapsed: s.optional(s.array(folderPath, { max: 1000 }), []),
  unseenNotify: s.optional(s.oneOf(['none', 'inbox', 'all']), 'all'),
  unseenType: s.optional(s.oneOf(['unseen', 'both']), 'unseen')
})
export const defaults = () => s.check(schema, {}).value
