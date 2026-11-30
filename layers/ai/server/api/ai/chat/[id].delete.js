// DELETE /api/ai/chat/:id: deletes a chat. Stops any turn of it (new_chat),
// forgets it in every session of the user and deletes the saved copy.

import { remove } from '#shared/api/ai.js'
import { agentHandlers } from '../../../lib/agent/handlers.js'

export default defineApiRoute(remove, args => agentHandlers.remove(args))
