// memory_write: append to, replace or remove one "## Section" of a memory
// file. Refuses secrets and writes over the cap. Emits a memory event.

import { applyMemoryOp, checkMemorySize, memoryKeyFor, memoryToolResult, refuseMemorySecrets, sectionName } from './memory.js'

export default {
  name: 'memory_write',
  async run(ctx, { scope, key, op, section, text = '' }) {
    const k = memoryKeyFor(scope, key)
    const name = sectionName(section)
    if (op !== 'remove_section') refuseMemorySecrets(name, text)
    const before = await ctx.aiStore.read(scope, k)
    const next = applyMemoryOp(before.text, { op, section: name, text })
    checkMemorySize(scope, next)
    const after = await ctx.aiStore.write(scope, k, next)
    ctx.emit('memory', { scope, key: scope === 'user' ? null : k, op, section: name })
    return memoryToolResult(scope, after)
  }
}
