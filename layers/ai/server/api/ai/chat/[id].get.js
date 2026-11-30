// GET /api/ai/chat/:id: one saved chat as its log, for the pane to replay.

import { getChat } from '#shared/api/ai.js'
import { agentHandlers } from '../../../lib/agent/handlers.js'

export default defineApiRoute(getChat, args => agentHandlers.get(args))
