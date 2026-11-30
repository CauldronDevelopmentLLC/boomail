// The agent's tools: name -> run(ctx, args), from mail/ (B2) and act/ (B3).
// Each module is { name, run } (shared/ai-tools.js). The loop takes the map
// as a parameter, so loop tests use stub tools. buildAgentTools() refuses an
// unknown name, a missing run or a duplicate, so a wiring mistake fails at
// start, not in a chat.

import { TOOL_NAMES } from '#shared/ai-tools.js'
import { MAIL_TOOLS } from './mail/index.js'
import { actTools, runSummarizeJob } from './act/index.js'

// modules: [{ name, run }] -> { name: run }, frozen, in TOOL_NAMES order.
export function buildAgentTools(modules) {
  const map = {}
  for (const m of modules) {
    const name = m?.name
    if (!TOOL_NAMES.includes(name)) throw new Error(`tools/index.js: unknown tool ${JSON.stringify(name)}.`)
    if (typeof m.run !== 'function') throw new Error(`tools/index.js: ${name} has no run().`)
    if (map[name]) throw new Error(`tools/index.js: ${name} is listed twice.`)
    map[name] = (ctx, args) => m.run(ctx, args)
  }
  return Object.freeze(Object.fromEntries(TOOL_NAMES.filter(n => map[n]).map(n => [n, map[n]])))
}

export const agentTools = buildAgentTools([...MAIL_TOOLS, ...Object.values(actTools)])

// start_job: runJob(ctx, jobId) -> jobResult (B3).
export const AGENT_JOB_RUNNER = runSummarizeJob
export const agentJobRunner = AGENT_JOB_RUNNER
