// POST /api/ai/compact: summarizes all but the last 4 exchanges of a chat.

import { compact } from '#shared/api/ai.js'
import { agentHandlers } from '../../lib/agent/handlers.js'

export default defineApiRoute(compact, args => agentHandlers.compact(args))
