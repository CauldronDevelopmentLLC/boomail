// memory_read: one memory file (user, address or domain).

import { memoryKeyFor, memoryToolResult } from './memory.js'

export default {
  name: 'memory_read',
  async run(ctx, { scope, key }) {
    const d = await ctx.aiStore.read(scope, memoryKeyFor(scope, key))
    return memoryToolResult(scope, d)
  }
}
