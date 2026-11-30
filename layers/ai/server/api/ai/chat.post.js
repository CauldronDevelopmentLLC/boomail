// POST /api/ai/chat: one chat turn, streamed (CHAT_EVENTS). See
// server/lib/agent/handlers.js and loop.js.

import { chat } from '#shared/api/ai.js'
import { agentHandlers } from '../../lib/agent/handlers.js'

export default defineStreamRoute(chat, args => agentHandlers.chat(args))
