// POST /api/ai/chat/:id/stop: stops the running or paused turn of a chat.

import { stop } from '#shared/api/ai.js'
import { agentHandlers } from '../../../../lib/agent/handlers.js'

export default defineApiRoute(stop, args => agentHandlers.stop(args))
