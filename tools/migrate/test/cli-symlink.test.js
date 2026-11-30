// The release runs the importer through the /opt/boomail/current symlink.
// It must still start (it once exited silently because the paths differed).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'bm-cli-link-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('cli started through a symlink', () => {
  it('runs and prints its usage', () => {
    symlinkSync(ROOT, join(dir, 'current'))
    const out = execFileSync('node', [join(dir, 'current', 'tools/migrate/cli.js'), '--help'], { encoding: 'utf8' })
    expect(out).toMatch(/^Usage: cli\.js/)
  })
})
