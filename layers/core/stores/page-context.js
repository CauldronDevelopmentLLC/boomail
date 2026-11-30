// The page context behind this.$pageContext (contract: shared/page-context.js):
// what the user is looking at, for the AI pane. The list, the reader and
// compose publish their part with set(owner, part) and drop it with
// clear(owner); the AI layer only reads it. Plain modules may import it:
//   import { pageContext } from '#layers/core/stores/page-context.js'

import { reactive } from 'vue'
import { createPageContext } from '#shared/page-context.js'

export const pageContext = createPageContext({ reactive })
