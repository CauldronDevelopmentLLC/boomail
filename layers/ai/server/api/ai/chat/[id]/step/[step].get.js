// GET /api/ai/chat/:id/step/:step: one tool step's arguments and result.

import { getStep } from '#shared/api/ai.js'
import { agentHandlers } from '../../../../../lib/agent/handlers.js'

export default defineApiRoute(getStep, args => agentHandlers.step(args))
