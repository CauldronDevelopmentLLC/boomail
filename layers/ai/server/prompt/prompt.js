// The system prompt: system.md (plan #ai-prompt) with its version, filled
// per turn. Nitro bundles .md imports as text; Vitest has no such loader,
// so tests read the file from disk instead.

const FIELDS = ['name', 'address', 'date', 'timezone', 'language', 'instructions', 'memory', 'contact_memory', 'page_context']
const TAGS = ['user_instructions', 'memory', 'contact_memory', 'page_context']

let cached = null

async function readTemplate() {
  if (process.env.VITEST) {
    const { readFile } = await import('node:fs/promises')
    const file = ['system', 'md'].join('.')
    return readFile(new URL(file, import.meta.url), 'utf8')
  }
  return (await import('./system.md')).default
}

// '---\nversion: 1\n---\n...' -> { version: 1, template }
export function parsePrompt(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
  const version = Number(/^version:\s*(\d+)\s*$/m.exec(m?.[1] || '')?.[1])
  if (!m || !Number.isInteger(version)) throw new Error('prompt/system.md needs a version line in its front matter.')
  return { version, template: text.slice(m[0].length) }
}

export async function loadSystemPrompt() {
  if (!cached) cached = parsePrompt(await readTemplate())
  return cached
}

// Text the user or the agent wrote cannot close our tags.
const fence = text => String(text ?? '').replace(new RegExp(`</?\\s*(${TAGS.join('|')})\\s*>`, 'gi'), m => m.replace('<', '&lt;'))

// Fills {field} once. Values are never scanned for more fields.
export function fillSystemPrompt(template, values) {
  return template.replace(/\{([a-z_]+)\}/g, (all, k) => {
    if (!FIELDS.includes(k)) return all
    const v = values[k]
    return v === undefined || v === null || v === '' ? (['name', 'address'].includes(k) ? '' : '(none)') : fence(v)
  })
}
