// Signatures in the plain text body (plan #spec-compose).
//
// The signature chunk is "\n\n" + the signature text (users who want a "-- "
// line put it in the signature). It
// sits at the end of the body, or above the quoted text when sigFirst is on.
// compose.init returns its range in message.body. The editor keeps the range
// up to date as the user types, so a From change can swap the chunk without
// touching user text. If the chunk no longer holds what boomail put there,
// the user edited it, and boomail leaves it alone.

// The text boomail inserts for a signature, or "" for none.
export function signatureChunk(signature) {
  const text = String(signature || '').replace(/\r\n/g, '\n').replace(/\s+$/, '')
  if (!text.trim()) return ''
  return '\n\n' + text
}

// Lays out a new body.
//   quote: the quoted or forwarded text ("" for none)
//   chunk: from signatureChunk()
//   sigFirst: put the chunk above the quote
// Returns { body, range } where range is { start, end } of the chunk. With no
// signature, range is the empty spot where one would go.
export function layoutBody({ quote = '', chunk = '', sigFirst = false } = {}) {
  if (!quote) return { body: chunk, range: { start: 0, end: chunk.length } }
  if (sigFirst) {
    const body = chunk + '\n\n' + quote
    return { body, range: { start: 0, end: chunk.length } }
  }
  const head = '\n\n' + quote
  return { body: head + chunk, range: { start: head.length, end: head.length + chunk.length } }
}

// Where a signature would go in a body that has none, for a null range from
// compose.init.
export function emptyRange(body, { hasQuote = false, sigFirst = false } = {}) {
  const at = hasQuote && sigFirst ? 0 : body.length
  return { start: at, end: at }
}

// Moves range after one edit from oldText to newText. Returns
// { range, touched } where touched is true when the edit changed text inside
// the range. The diff is matched from the end first, so an ambiguous edit
// (typing a newline next to the chunk's leading newlines) counts as before
// the range. Typing right at its start counts as before it; typing right at
// its end counts as an edit of the signature.
export function adjustRange(oldText, newText, range) {
  if (!range || oldText === newText) return { range, touched: false }
  const max = Math.min(oldText.length, newText.length)
  let sfx = 0
  while (sfx < max && oldText[oldText.length - 1 - sfx] === newText[newText.length - 1 - sfx]) sfx++
  let p = 0
  while (p < max - sfx && oldText[p] === newText[p]) p++
  const oldEnd = oldText.length - sfx
  const delta = newText.length - oldText.length
  const { start, end } = range
  if (oldEnd <= start) return { range: { start: start + delta, end: end + delta }, touched: false }
  if (p > end || (p === end && oldEnd > end)) return { range, touched: false }
  const s = Math.min(start, p)
  return { range: { start: s, end: Math.max(s, Math.max(end, oldEnd) + delta) }, touched: true }
}

// Replaces the chunk oldChunk at range with newChunk.
// Returns { ok: true, body, range } or { ok: false } when the range does not
// hold oldChunk (the user edited the signature).
export function swapSignature(body, range, oldChunk, newChunk) {
  if (!range || range.start < 0 || range.end > body.length || range.start > range.end) return { ok: false }
  if (body.slice(range.start, range.end) !== oldChunk) return { ok: false }
  const out = body.slice(0, range.start) + newChunk + body.slice(range.end)
  return { ok: true, body: out, range: { start: range.start, end: range.start + newChunk.length } }
}

// The Add signature button: puts the signature in again at the signature
// spot. It replaces the chunk boomail put there when the user left it as it
// is (or removed it); after a signature the user changed, it adds the new
// one below theirs. Returns { body, added }; added is false when signature
// is empty (the body stays as it is).
export function insertSignature(state, body, signature) {
  const next = signatureChunk(signature)
  if (!next) return { body, added: false }
  const max = body.length
  const start = Math.min(Math.max(0, state.range?.start ?? max), max)
  const end = Math.min(Math.max(start, state.range?.end ?? start), max)
  const held = body.slice(start, end)
  const keep = held !== state.chunk && held.trim() !== ''
  const at = keep ? end : start
  const out = body.slice(0, at) + next + body.slice(end)
  state.range = { start: at, end: at + next.length }
  state.chunk = next
  state.signature = String(signature || '')
  state.edited = false
  return { body: out, added: true }
}

// Editor state for one compose window.
//   createSignatureState({ body, range, signature, prefs, hasQuote })
//     range: from compose.init (null when there is no signature)
//     signature: the chosen entry's signature text
//     prefs: the signature prefs { sigFirst }
// Call trackEdit(state, oldBody, newBody) on every body change and
// changeSignature(state, body, newSignature) when From changes.
export function createSignatureState({ body = '', range = null, signature = '', prefs = {}, hasQuote = false } = {}) {
  return {
    prefs: { sigFirst: !!prefs.sigFirst },
    range: range ? { ...range } : emptyRange(body, { hasQuote, sigFirst: !!prefs.sigFirst }),
    // What boomail put in the range, as the server laid it out.
    chunk: range ? body.slice(range.start, range.end) : '',
    signature: String(signature || ''),
    edited: false
  }
}

export function trackEdit(state, oldBody, newBody) {
  const r = adjustRange(oldBody, newBody, state.range)
  state.range = r.range
  if (r.touched) state.edited = newBody.slice(state.range.start, state.range.end) !== state.chunk
  return state
}

// Returns { body, updated }. updated is false when the user edited the
// signature; then the body stays as it is.
export function changeSignature(state, body, signature) {
  const next = signatureChunk(signature)
  if (next === state.chunk) return { body, updated: true }
  const r = swapSignature(body, state.range, state.chunk, next)
  if (!r.ok) {
    state.edited = true
    return { body, updated: false }
  }
  state.range = r.range
  state.chunk = next
  state.signature = String(signature || '')
  state.edited = false
  return { body: r.body, updated: true }
}
