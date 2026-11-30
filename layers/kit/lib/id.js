// Unique DOM ids for labels, hints and ARIA links.
let n = 0
export const nextId = prefix => `${prefix}-${++n}`
