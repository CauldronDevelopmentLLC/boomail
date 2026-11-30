// DELETE /api/ai/chats: deletes every saved chat of the user.

import { removeChats } from '#shared/api/ai.js'
import { agentHandlers } from '../../lib/agent/handlers.js'

export default defineApiRoute(removeChats, args => agentHandlers.removeAll(args))
