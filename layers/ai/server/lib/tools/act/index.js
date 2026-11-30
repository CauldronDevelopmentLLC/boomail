// B3's act tools, for B1's tools/index.js:
//
//   import { actTools, runSummarizeJob } from './act/index.js'
//   actTools.memory_write.run(ctx, args)
//
// actTools maps each tool name to its { name, run(ctx, args) } module.
// runSummarizeJob(ctx, jobIdOrEstimate) runs an accepted summarize_job
// estimate on chat action start_job (estimates live in ctx.chat.jobs).

import memoryRead from './memory-read.js'
import memoryWrite from './memory-write.js'
import proposeDraft from './propose-draft.js'
import proposeMoves from './propose-moves.js'
import summarizeJob, { runSummarizeJob } from './summarize-job.js'
import attachmentText from './attachment-text.js'

export const actTools = Object.freeze(Object.fromEntries(
  [memoryRead, memoryWrite, proposeDraft, proposeMoves, summarizeJob, attachmentText].map(t => [t.name, t])
))

export { runSummarizeJob }
