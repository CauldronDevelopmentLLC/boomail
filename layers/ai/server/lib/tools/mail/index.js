// The mail tools (B2) for tools/index.js (B1): each { name, run(ctx, args) }.
//
//   import { MAIL_TOOLS } from './mail/index.js'
//   for (const t of MAIL_TOOLS) runs[t.name] = t.run

import listFolders from './list_folders.js'
import listMessages from './list_messages.js'
import search from './search.js'
import readMessage from './read_message.js'
import readHeaders from './read_headers.js'
import readThread from './read_thread.js'
import getIdentities from './get_identities.js'
import correspondence from './correspondence.js'
import followups from './followups.js'

export const MAIL_TOOLS = Object.freeze([
  listFolders, listMessages, search, readMessage, readHeaders, readThread, getIdentities, correspondence, followups
])
