// Lists source files for the check scripts. Skips build output and packages.

import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))

const SKIP = new Set(['node_modules', '.git', '.nuxt', '.output', '.data', '.cache', 'coverage', 'test-results', 'playwright-report'])

export function listFiles(dirs = ['.'], root = ROOT) {
  const out = []
  const walk = dir => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (SKIP.has(e.name) || e.name.startsWith('.nuxt-') || e.name.startsWith('.output-')) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) out.push(relative(root, p))
    }
  }
  for (const d of dirs) walk(join(root, d))
  return out.sort()
}

// The paths given on the command line, or the whole repo.
export const argDirs = () => (process.argv.slice(2).length ? process.argv.slice(2) : ['.'])
