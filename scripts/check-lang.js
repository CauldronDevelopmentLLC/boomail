// Enforces the language decisions (plan #decisions):
//   no .ts, .tsx, .mts, .cts or .d.ts files; no tsconfig.json
//   .vue files: no <script setup>, no lang="ts", no setup() option,
//   templates are Pug (<template lang="pug">), styles are Stylus
//   no composables/ directories in layers
//   node scripts/check-lang.js [dir ...]     default: the whole repo

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, listFiles, argDirs } from './files.js'

export function checkVue(source) {
  const problems = []
  const lineOf = i => source.slice(0, i).split('\n').length
  for (const m of source.matchAll(/<script\b([^>]*)>/g)) {
    if (/\bsetup\b/.test(m[1])) problems.push({ line: lineOf(m.index), message: '<script setup> is not allowed. Use the Options API.' })
    if (/\blang\s*=\s*["'](ts|tsx)["']/.test(m[1])) problems.push({ line: lineOf(m.index), message: 'TypeScript is not allowed.' })
  }
  const script = source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)
  if (script) {
    const at = script.index + script[0].indexOf(script[1])
    const s = /^\s*(async\s+)?setup\s*\(|^\s*setup\s*:/m.exec(script[1])
    if (s) problems.push({ line: lineOf(at + s.index) + 1, message: 'The setup() option is not allowed. Use data, computed and methods.' })
  }
  for (const m of source.matchAll(/<template\b([^>]*)>/g)) {
    if (!/\blang\s*=\s*["']pug["']/.test(m[1]) && source.slice(0, m.index).lastIndexOf('<template') === -1) {
      problems.push({ line: lineOf(m.index), message: 'Templates are Pug: <template lang="pug">.' })
    }
  }
  for (const m of source.matchAll(/<style\b([^>]*)>/g)) {
    if (!/\blang\s*=\s*["']stylus["']/.test(m[1])) problems.push({ line: lineOf(m.index), message: 'Styles are Stylus: <style lang="stylus" scoped>.' })
  }
  return problems
}

export function checkPath(rel) {
  if (/\.(ts|tsx|mts|cts)$/.test(rel)) return [{ line: 1, message: 'TypeScript files are not allowed. Use .js.' }]
  if (/(^|\/)tsconfig(\.[\w-]+)?\.json$/.test(rel)) return [{ line: 1, message: 'No tsconfig: boomail has no type checker.' }]
  if (/^layers\/[^/]+\/(app\/)?composables\//.test(rel)) return [{ line: 1, message: 'No composables. Use plugins and store modules.' }]
  return []
}

function main() {
  const files = listFiles(argDirs())
  const problems = []
  for (const f of files) {
    for (const p of checkPath(f)) problems.push({ file: f, ...p })
    if (f.endsWith('.vue')) for (const p of checkVue(readFileSync(join(ROOT, f), 'utf8'))) problems.push({ file: f, ...p })
  }
  for (const p of problems) console.error(`${p.file}:${p.line}: ${p.message}`)
  if (problems.length) {
    console.error(`check-lang: ${problems.length} problem(s).`)
    process.exit(1)
  }
  console.log(`check-lang: ${files.length} file(s) OK.`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
