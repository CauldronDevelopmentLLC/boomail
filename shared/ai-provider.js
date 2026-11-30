// The provider contract (plan #ai-provider). B1 writes the interface in
// layers/ai/server/utils/providers/provider.js, the OpenRouter adapter and a
// scripted fake that reads test/fixtures/ai/providers/*.json. No test calls
// a real model.
//
//   checkKey(key)   -> { ok, label?, limit?, usage? }   limit and usage in USD
//   listModels(key) -> [providerModel]
//   chat({ key, model, effort, messages, tools, signal })
//                   -> async iterator of chunks (CHUNKS below)
// messages are OpenAI chat-completions messages: { role: 'system' | 'user' |
// 'assistant' | 'tool', content, tool_calls?, tool_call_id? }. tools come
// from toolsForModel() in shared/ai-tools.js. Errors are BoomailError:
// AI_KEY_INVALID (401), AI_CREDIT (402), AI_BUSY (429), AI_PROVIDER (other).
// An aborted signal ends the iterator with an AbortError.

import * as s from './schema.js'

export const PROVIDER = Object.freeze(['id', 'checkKey', 'listModels', 'chat'])

const count = s.number({ int: true, min: 0 })
const price = s.nullable(s.number({ min: 0 }))

export const providerModel = s.object({
  id: s.string({ min: 1, max: 200 }),
  name: s.string({ max: 200 }),
  contextLength: s.nullable(s.number({ int: true, min: 1 })),
  priceIn: price, // USD per 1M prompt tokens
  priceOut: price,
  tools: s.boolean(),
  reasoning: s.boolean()
})

export const keyCheck = s.object({
  ok: s.boolean(),
  label: s.optional(s.nullable(s.string({ max: 200 }))),
  limit: s.optional(s.nullable(s.number({ min: 0 }))),
  usage: s.optional(s.nullable(s.number({ min: 0 })))
})

// What chat() yields. Text comes in deltas. A tool call comes whole, with
// its arguments as the JSON text the model wrote (it may be bad JSON). usage
// comes once per call, before done.
export const CHUNKS = Object.freeze({
  text: s.object({ type: s.oneOf(['text']), text: s.string({ min: 1 }) }),
  tool_call: s.object({
    type: s.oneOf(['tool_call']),
    id: s.string({ min: 1, max: 200 }),
    name: s.string({ min: 1, max: 100 }),
    arguments: s.string()
  }),
  usage: s.object({
    type: s.oneOf(['usage']),
    promptTokens: count,
    completionTokens: count,
    cost: price // USD
  }),
  done: s.object({ type: s.oneOf(['done']), finish: s.oneOf(['stop', 'tool_calls', 'length', 'error']) })
})

export const chunk = s.union(...Object.values(CHUNKS))

// ---------------------------------------------------------------------------
// Fake provider scripts: test/fixtures/ai/providers/<name>.json. See
// test/fixtures/ai/README.md. Each call of chat() takes the next entry of
// calls and yields its chunks; a script that runs out fails the test.

const scriptChunk = s.union(
  CHUNKS.text,
  // args: an object the fake turns into JSON; arguments: raw text (to test bad JSON).
  s.object({
    type: s.oneOf(['tool_call']),
    id: s.string({ min: 1, max: 200 }),
    name: s.string({ min: 1, max: 100 }),
    args: s.optional(s.custom(v => v !== null && typeof v === 'object' && !Array.isArray(v), 'Must be an object.')),
    arguments: s.optional(s.string())
  }),
  CHUNKS.usage,
  CHUNKS.done,
  // Wait before the next chunk, to test Stop and closed requests.
  s.object({ type: s.oneOf(['wait']), ms: s.number({ int: true, min: 0, max: 60000 }) })
)

export const fakeCall = s.object({
  doc: s.optional(s.string({ max: 500 })),
  // Checks on the request the loop sends; a mismatch fails the test.
  expect: s.optional(s.object({
    model: s.optional(s.string({ max: 200 })),
    lastRole: s.optional(s.oneOf(['user', 'tool', 'assistant', 'system'])),
    contains: s.optional(s.array(s.string({ min: 1 }))), // text somewhere in the messages
    notContains: s.optional(s.array(s.string({ min: 1 }))),
    toolResult: s.optional(s.string({ min: 1, max: 100 })), // the last message is this tool's result
    tools: s.optional(s.boolean()) // tools were offered
  })),
  chunks: s.optional(s.array(scriptChunk), () => []),
  // Throw this instead of (or after) the chunks.
  error: s.optional(s.object({
    code: s.oneOf(['AI_KEY_INVALID', 'AI_CREDIT', 'AI_BUSY', 'AI_PROVIDER']),
    message: s.string({ max: 500 })
  }))
})

export const fakeScript = s.object({
  name: s.string({ min: 1, max: 100, pattern: /^[a-z0-9-]+$/ }),
  doc: s.string({ min: 1, max: 1000 }),
  key: s.optional(s.object({ ok: s.boolean(), label: s.optional(s.string()), limit: s.optional(s.nullable(s.number())), usage: s.optional(s.nullable(s.number())) })),
  models: s.optional(s.array(providerModel)),
  calls: s.array(fakeCall, { min: 1, max: 200 })
})
