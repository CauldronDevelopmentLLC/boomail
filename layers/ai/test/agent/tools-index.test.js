import { describe, it, expect } from 'vitest'
import { TOOL_NAMES } from '#shared/ai-tools.js'
import { buildAgentTools, agentTools, agentJobRunner } from '../../server/lib/tools/index.js'
import { runSummarizeJob } from '../../server/lib/tools/act/index.js'

describe('tools/index.js', () => {
  it('wires every tool of the contract, in TOOL_NAMES order', () => {
    expect(Object.keys(agentTools)).toEqual([...TOOL_NAMES])
    for (const run of Object.values(agentTools)) expect(typeof run).toBe('function')
    expect(Object.isFrozen(agentTools)).toBe(true)
  })

  it('wires B3\'s job runner for start_job', () => {
    expect(agentJobRunner).toBe(runSummarizeJob)
  })

  it('maps name -> run and keeps this', async () => {
    const mod = { name: 'list_folders', k: 7, async run(ctx, args) { return [this.k, ctx, args] } }
    const map = buildAgentTools([mod])
    expect(await map.list_folders('ctx', 'args')).toEqual([7, 'ctx', 'args'])
  })

  it('refuses unknown names, a missing run and duplicates', () => {
    expect(() => buildAgentTools([{ name: 'send_mail', run() {} }])).toThrow(/unknown tool/)
    expect(() => buildAgentTools([{ name: 'search' }])).toThrow(/no run/)
    expect(() => buildAgentTools([{ name: 'search', run() {} }, { name: 'search', run() {} }])).toThrow(/twice/)
  })
})
