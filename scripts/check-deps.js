// Fails when package.json has a package that is not on the allowlist in plan
// #spec-deps, or a version that is not pinned exactly. Prints the number of
// installed production packages so growth is easy to see.
//   node scripts/check-deps.js

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './files.js'

// pdfjs-dist: phase 4, PDF text for the AI agent (layers/ai/server/lib/attachment-text.js only).
export const RUNTIME = ['nuxt', 'vue', 'postal-mime', '@lucide/vue', 'pdfjs-dist']
export const DEV = ['eslint', '@eslint/js', 'eslint-plugin-vue', 'globals', 'vitest', '@vitejs/plugin-vue',
  '@vue/test-utils', 'happy-dom', 'pug', 'stylus', '@playwright/test']
export const BANNED = ['zod', 'imapflow', 'nodemailer', 'dompurify', 'typescript', 'vue-tsc', 'pinia', '@nuxtjs/i18n', 'lucide-vue-next']

export function checkPackage(pkg) {
  const problems = []
  const check = (deps = {}, allowed, kind) => {
    for (const [name, version] of Object.entries(deps)) {
      if (!allowed.includes(name)) problems.push(`${kind} ${name} is not on the allowlist (plan #spec-deps).`)
      if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push(`${kind} ${name}@${version} is not pinned to an exact version.`)
    }
  }
  check(pkg.dependencies, RUNTIME, 'dependency')
  check(pkg.devDependencies, DEV, 'devDependency')
  for (const k of ['peerDependencies', 'optionalDependencies']) {
    if (pkg[k] && Object.keys(pkg[k]).length) problems.push(`${k} is not used in boomail.`)
  }
  return problems
}

export function checkLock(lock) {
  const problems = []
  let prod = 0
  for (const [path, info] of Object.entries(lock.packages || {})) {
    if (!path) continue
    const name = path.slice(path.lastIndexOf('node_modules/') + 13)
    if (BANNED.includes(name)) problems.push(`${name} is installed (${path}). It is banned.`)
    if (!info.dev && !info.devOptional) prod++
  }
  return { problems, prod }
}

function main() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const problems = checkPackage(pkg)
  let prod = 0
  const lockPath = join(ROOT, 'package-lock.json')
  if (existsSync(lockPath)) {
    const r = checkLock(JSON.parse(readFileSync(lockPath, 'utf8')))
    problems.push(...r.problems)
    prod = r.prod
  } else {
    problems.push('package-lock.json is missing.')
  }
  for (const p of problems) console.error(`check-deps: ${p}`)
  if (problems.length) process.exit(1)
  console.log(`check-deps: OK. ${Object.keys(pkg.dependencies).length} runtime packages listed, ${prod} production packages installed.`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
