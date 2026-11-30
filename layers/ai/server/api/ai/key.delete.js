// DELETE /api/ai/key: forget the saved key, and stop the user's running
// turn or compaction and end their paused turns, so nothing more is spent
// on the key. This works even while ai.json turns AI off, so a user can
// always remove their key.
import { removeKey } from '#shared/api/ai.js'
import { agentStopUser } from '../../lib/agent/turns.js'

export default defineApiRoute(removeKey, async ({ event, session }) => {
  await useAiStore(event).removeKey()
  agentStopUser(session.user, 'user')
})
