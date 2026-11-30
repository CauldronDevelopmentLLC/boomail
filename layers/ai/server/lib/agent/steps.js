// The details of one tool step for the pane (GET /api/ai/chat/:id/step/:step):
// the arguments the agent called it with and what it got back, from the
// chat's model history. Nothing new is stored: the history already holds
// both. Compaction replaces old results with a stub (state removed) and
// summarizes old exchanges away (the step is then not found).
//
// Providers may reuse tool call ids across turns ("call_1"), so back says
// which one: 0 is the last call with that id, 1 the one before, and so on.
// Counted from the end, it stays right when compaction drops older calls.

export const MAX_DETAIL_CHARS = 1000000

function pretty(value) {
  const text = JSON.stringify(value, null, 2)
  if (text === undefined) return null
  return text.length <= MAX_DETAIL_CHARS ? text : JSON.stringify(value).slice(0, MAX_DETAIL_CHARS)
}

function argsText(raw) {
  if (raw === undefined || raw === null || raw === '') return null
  try {
    return pretty(JSON.parse(raw))
  } catch {
    return String(raw).slice(0, MAX_DETAIL_CHARS)
  }
}

// state: ok, error (the tool failed or refused; result is the error),
// truncated (result is the start of the JSON), removed (compacted), missing
// (no result yet: the step was still running).
function resultOf(message) {
  if (!message) return { state: 'missing', result: null }
  let j
  try {
    j = JSON.parse(message.content)
  } catch {
    return { state: 'ok', result: String(message.content ?? '').slice(0, MAX_DETAIL_CHARS) }
  }
  if (j?.removed) return { state: 'removed', result: null }
  if (j?.truncated && typeof j.partial === 'string') return { state: 'truncated', result: j.partial.slice(0, MAX_DETAIL_CHARS) }
  if (j?.result?.error) return { state: 'error', result: pretty(j.result.error) }
  return { state: 'ok', result: pretty(j?.result ?? j) }
}

// -> { id, name, args, result, state } or null when the step is not there.
export function agentStepDetails(messages, stepId, back = 0) {
  let seen = 0
  for (let i = (messages || []).length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' || !m.tool_calls?.length) continue
    const call = [...m.tool_calls].reverse().find(c => c.id === stepId)
    if (!call) continue
    if (seen++ < back) continue
    let answer = null
    for (let j = i + 1; j < messages.length && messages[j].role === 'tool'; j++) {
      if (messages[j].tool_call_id === stepId) { answer = messages[j]; break }
    }
    return { id: stepId, name: String(call.function?.name || 'unknown').slice(0, 200), args: argsText(call.function?.arguments), ...resultOf(answer) }
  }
  return null
}
