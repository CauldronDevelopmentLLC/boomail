// The mail layer's part of the page context (shared/page-context.js), for
// the AI pane. Core gives it as this.$pageContext; a build without core
// support or without the assistant has none, so every call here does
// nothing then. A part the contract refuses is dropped: the page context
// must never break the mail view.
//
//   publish(vm, owner, part)    this.$pageContext.set(owner, part)
//   unpublish(vm, owner)        this.$pageContext.clear(owner)
//   onPageEvent(vm, name, fn)   this.$pageContext.on(name, fn); returns off()

export const LIST_OWNER = 'mail:list'
export const READER_OWNER = 'mail:reader'

// The contract's cap on selection refs.
export const MAX_SELECTION = 1000

const store = vm => {
  const pc = vm?.$pageContext
  return pc && typeof pc === 'object' ? pc : null
}

export function publish(vm, owner, part) {
  const pc = store(vm)
  if (typeof pc?.set !== 'function') return false
  try {
    pc.set(owner, part)
    return true
  } catch {
    return false
  }
}

export function unpublish(vm, owner) {
  const pc = store(vm)
  if (typeof pc?.clear !== 'function') return
  try {
    pc.clear(owner)
  } catch { /* nothing to clear */ }
}

export function onPageEvent(vm, name, fn) {
  const pc = store(vm)
  if (typeof pc?.on !== 'function') return () => {}
  try {
    const off = pc.on(name, fn)
    return typeof off === 'function' ? off : () => {}
  } catch {
    return () => {}
  }
}

// A page ref { folder, uid, uidValidity? }; uidValidity only when known.
export function pageRef(folder, uid, uidValidity) {
  const ref = { folder, uid }
  if (Number.isInteger(uidValidity) && uidValidity > 0) ref.uidValidity = uidValidity
  return ref
}
