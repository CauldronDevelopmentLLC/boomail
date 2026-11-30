// A small in-memory SieveStore for the filters tests. It does not parse
// Sieve: checkScript refuses any line that holds "BAD" and names that line.
export function fakeSieve({ scripts = {}, active = null } = {}) {
  const store = new Map(Object.entries(scripts))
  const state = { active, puts: 0, checks: 0 }
  const lineOf = content => content.split(/\r?\n/).findIndex(l => l.includes('BAD')) + 1
  return {
    state,
    store,
    listScripts: async () => [...store.keys()].map(name => ({ name, active: name === state.active })),
    getScript: async name => store.has(name) ? store.get(name) : null,
    checkScript: async content => {
      state.checks++
      const line = lineOf(content)
      return line ? { ok: false, errors: [{ line, message: 'unknown test' }] } : { ok: true, errors: [] }
    },
    putScript: async (name, content) => {
      state.puts++
      store.set(name, content)
    },
    setActive: async name => {
      if (name && !store.has(name)) throw Object.assign(new Error('no script'), { code: 'NOT_FOUND' })
      state.active = name || null
    },
    deleteScript: async name => { store.delete(name) }
  }
}

// n synthetic rules, about the shape of dan's 1,678 rules.
const FIELDS = ['from', 'to', 'cc', 'tocc', 'subject', 'header', 'body']
export function syntheticRules(n) {
  return Array.from({ length: n }, (_, i) => {
    const field = FIELDS[i % FIELDS.length]
    const r = { field, value: `list-${i}@example.org`, folder: `INBOX.Lists.L${i % 120}` }
    if (field === 'header') r.header = 'List-Id'
    return r
  })
}
