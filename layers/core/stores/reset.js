// Sign out and session end clear every client store. A store registers its
// clear function here: onClear(() => { myStore.items = [] }).
// Feature stores may use it too: import { onClear } from '#layers/core/stores/reset.js'

const clears = new Set()

export function onClear(fn) {
  clears.add(fn)
  return () => clears.delete(fn)
}

export function clearStores() {
  for (const fn of clears) {
    try { fn() } catch (err) { console.error('boomail: clearing a store failed', err) }
  }
}
