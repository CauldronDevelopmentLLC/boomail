// Unit tests for deploy/release.js. The full build runs by hand (npm run release).

import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { importerFiles, stageImporter, parseArgs, versionText, serverCommands, dependencyFields, listFiles, stripSourceMaps, scanForLeaks, machineNeedles } from '../release.js'

describe('release.js', () => {
  it('reads its flags and refuses unknown ones', () => {
    expect(parseArgs([])).toEqual({ skipCi: false, linkModules: false, keep: false, help: false })
    expect(parseArgs(['--skip-ci', '--link-modules'])).toMatchObject({ skipCi: true, linkModules: true })
    expect(() => parseArgs(['--force'])).toThrow(/Unknown option/)
  })

  it('lists every file in a directory, sorted', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-release-test-'))
    try {
      fs.mkdirSync(path.join(dir, '.output/server'), { recursive: true })
      fs.writeFileSync(path.join(dir, '.output/server/index.mjs'), 'export {}\n')
      fs.writeFileSync(path.join(dir, 'VERSION'), 'commit x\n')
      expect(listFiles(dir)).toEqual(['.output/server/index.mjs', 'VERSION'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('records the commit, date, Node version, base URL and CI result', () => {
    const v = versionText({ sha: 'abc123def', shortSha: 'abc123d', date: '2026-11-15T00:00:00Z', node: 'v20.19.2', skipCi: true })
    expect(v).toBe('commit abc123def\nshort abc123d\nbuilt 2026-11-15T00:00:00Z\nnode v20.19.2\nbase /boomail/\nci skipped\n')
  })

  it('prints the deploy command, the rollback and the manual way, with no checksum step', () => {
    const text = serverCommands('boomail-abc123d')
    expect(text).toContain('deploy/deploy.sh <server> releases/boomail-abc123d.tar.gz')
    expect(text).toContain('/opt/boomail/current/deploy/stage.sh rollback release')
    expect(text).toContain('/opt/boomail/releases/boomail-abc123d/deploy/stage.sh release /opt/boomail/releases/boomail-abc123d.tar.gz')
    expect(text).not.toMatch(/sha256|SHA256SUMS/i)
  })

  it('compares only the dependency fields of package.json', () => {
    const a = { name: 'x', scripts: { a: '1' }, dependencies: { vue: '1' }, devDependencies: {} }
    expect(dependencyFields(a)).toBe(dependencyFields({ ...a, scripts: { b: '2' } }))
    expect(dependencyFields(a)).not.toBe(dependencyFields({ ...a, dependencies: { vue: '2' } }))
  })

  it('drops source maps and the comments that point to them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-release-test-'))
    try {
      fs.mkdirSync(path.join(dir, 'server/chunks'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'server/chunks/a.mjs'), 'export const a = 1\n//# sourceMappingURL=a.mjs.map\n')
      fs.writeFileSync(path.join(dir, 'server/chunks/a.mjs.map'), '{"sources":["/home/someone/x.js"]}')
      fs.writeFileSync(path.join(dir, 'server/b.css'), 'a{}\n/*# sourceMappingURL=b.css.map */\n')
      expect(stripSourceMaps(dir)).toBe(1)
      expect(listFiles(dir)).toEqual(['server/b.css', 'server/chunks/a.mjs'])
      expect(fs.readFileSync(path.join(dir, 'server/chunks/a.mjs'), 'utf8')).toBe('export const a = 1\n')
      expect(fs.readFileSync(path.join(dir, 'server/b.css'), 'utf8')).toBe('a{}\n')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('finds build machine paths anywhere in the release', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-release-test-'))
    try {
      const home = os.homedir()
      fs.mkdirSync(path.join(dir, 'server/chunks'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'server/chunks/clean.mjs'), 'import x from "../../node_modules/x/index.mjs"\n')
      expect(scanForLeaks(dir, machineNeedles([dir]).filter(n => !dir.startsWith(n)))).toEqual([])
      fs.writeFileSync(path.join(dir, 'server/chunks/leak.mjs'), `const p = "${home}/projects/app/node_modules/x"\n`)
      fs.writeFileSync(path.join(dir, 'server/bin.dat'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from('/tmp/build-xyz/src'), Buffer.from([0])]))
      const hits = scanForLeaks(dir, [home, '/tmp/build-xyz'])
      expect(hits).toEqual([
        { file: 'server/bin.dat', needle: '/tmp/build-xyz' },
        { file: 'server/chunks/leak.mjs', needle: home }
      ])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('looks for the home directory, the repo path and the extra paths', () => {
    const needles = machineNeedles(['/tmp/boomail-release-x'])
    expect(needles).toContain(os.homedir())
    expect(needles).toContain(path.resolve(fileURLToPath(new URL('../..', import.meta.url))))
    expect(needles).toContain('/tmp/boomail-release-x')
    expect(needles).not.toContain('/')
  })

  it('ships the importer and everything it imports, and nothing from npm', () => {
    const repo = fileURLToPath(new URL('../..', import.meta.url))
    const files = importerFiles(repo)
    expect(files).toContain('tools/migrate/cli.js')
    expect(files).toContain('tools/migrate/lib/importer.js')
    expect(files).toContain('shared/schema.js')
    expect(files.every(f => /^(tools\/migrate|shared|layers)\//.test(f) || ['deploy/safe-senders-site.js', 'deploy/ai-site.js'].includes(f))).toBe(true)
    expect(files.some(f => f.includes('/test/'))).toBe(false)
    // stage.sh safe-senders runs deploy/safe-senders-site.js, which needs shared/safe-senders.js.
    expect(files).toContain('deploy/safe-senders-site.js')
    expect(files).toContain('shared/safe-senders.js')
    // stage.sh ai checks ai.json with deploy/ai-site.js, which needs shared/ai-site.js.
    expect(files).toContain('deploy/ai-site.js')
    expect(files).toContain('shared/ai-site.js')
  })

  it('runs the staged importer with plain Node and no node_modules', () => {
    const repo = fileURLToPath(new URL('../..', import.meta.url))
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-release-test-'))
    try {
      stageImporter(repo, dir)
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))).toMatchObject({ type: 'module', imports: { '#shared/*': './shared/*' } })
      expect(fs.existsSync(path.join(dir, 'node_modules'))).toBe(false)
      const r = spawnSync(process.execPath, [path.join(dir, 'tools/migrate/cli.js'), '--help'], { cwd: '/', encoding: 'utf8' })
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('--users-file')
      const d = spawnSync(process.execPath, [path.join(dir, 'deploy/safe-senders-site.js'), '--help'], { cwd: '/', encoding: 'utf8' })
      expect(d.status, d.stderr).toBe(0)
      expect(d.stdout).toContain('usage: node safe-senders-site.js')
      const a = spawnSync(process.execPath, [path.join(dir, 'deploy/ai-site.js'), 'check', path.join(repo, 'deploy/ai.json.example')], { cwd: '/', encoding: 'utf8' })
      expect(a.status, a.stderr).toBe(0)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses an importer that needs an npm package', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-release-test-'))
    try {
      fs.mkdirSync(path.join(dir, 'tools/migrate/lib'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'tools/migrate/cli.js'), "import { x } from './lib/a.js'\n")
      fs.writeFileSync(path.join(dir, 'tools/migrate/lib/a.js'), "import fs from 'node:fs'\nimport z from 'some-package'\nexport const x = 1\n")
      expect(() => importerFiles(dir)).toThrow(/needs some-package \(in tools\/migrate\/lib\/a\.js\)/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
