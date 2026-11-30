// GET /api/ai/chats: the saved chats, newest first; with q, a full-text search.

import { chats } from '#shared/api/ai.js'
import { agentHandlers } from '../../lib/agent/handlers.js'

export default defineApiRoute(chats, args => agentHandlers.list(args))
