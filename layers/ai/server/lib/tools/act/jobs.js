// Pending summarize_job estimates, kept in ctx.chat.jobs (a Map that lives as
// long as the chat; B1 drops it on New chat and at session end), by proposal
// id, until the user clicks Start. Entries expire after JOB_TTL_MS and a chat
// keeps at most MAX_PENDING_JOBS.

import { BoomailError } from '#shared/errors.js'

export const JOB_TTL_MS = 6 * 60 * 60 * 1000
export const MAX_PENDING_JOBS = 20

function jobsOf(ctx) {
  const map = ctx.chat?.jobs
  if (!(map instanceof Map)) throw new BoomailError('INTERNAL', 'ctx.chat.jobs is missing.')
  return map
}

function prune(map, now = Date.now()) {
  for (const [id, v] of map) if (now - v.at > JOB_TTL_MS) map.delete(id)
  while (map.size > MAX_PENDING_JOBS) map.delete(map.keys().next().value)
}

export function rememberPendingJob(ctx, estimate) {
  const map = jobsOf(ctx)
  map.set(estimate.id, { estimate, at: Date.now() })
  prune(map)
}

// The estimate with this id, or null when it is unknown or expired.
export function findPendingJob(ctx, jobId) {
  const map = jobsOf(ctx)
  prune(map)
  return map.get(jobId)?.estimate ?? null
}

export function forgetPendingJob(ctx, jobId) {
  jobsOf(ctx).delete(jobId)
}
