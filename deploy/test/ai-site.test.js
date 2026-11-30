// Tests for deploy/ai-site.js: the ai.json template and the check stage.sh ai
// runs before it installs or keeps /etc/boomail/ai.json.

import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkSite, DEFAULT_MODELS } from '../../shared/ai-site.js'
import { checkText, render, summary } from '../ai-site.js'
import { DEPLOY } from './helpers.js'

const SCRIPT = path.join(DEPLOY, 'ai-site.js')
const TEMPLATE = fs.readFileSync(path.join(DEPLOY, 'ai.json.example'), 'utf8')
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })

describe('ai.json.example', () => {
  const doc = JSON.parse(render(TEMPLATE, 'mail.example.com'))
  it('passes the site check core runs', () => {
    expect(checkSite(doc).ok).toBe(true)
  })
  it('names every setting outright, as the plan has them', () => {
    expect(doc).toEqual({
      enabled: true,
      provider: 'openrouter',
      models: DEFAULT_MODELS.map(m => ({ ...m })),
      efforts: ['low', 'medium', 'high'],
      pauseAfterToolCalls: 50,
      autoCompactAt: 0.8,
      compactModel: 'meta/muse-ember',
      dataCollection: 'deny',
      authservId: 'mail.example.com'
    })
    expect(doc.models.map(m => [m.label, m.id])).toEqual([
      ['Fast', 'meta/muse-ember'], ['Balanced', 'openai/gpt-6.2-sol'], ['Best', 'anthropic/claude-opus-5.5']])
    expect(doc.models.filter(m => m.default).map(m => m.id)).toEqual(['meta/muse-ember'])
  })
  it('leaves authservId empty until stage.sh fills it in', () => {
    expect(JSON.parse(TEMPLATE).authservId).toBe('')
  })
})

describe('checkText', () => {
  const good = render(TEMPLATE, 'mail.example.com')
  it('accepts the template and a site with AI off', () => {
    expect(checkText(good).ok).toBe(true)
    const off = checkText(good.replace('"enabled": true', '"enabled": false'))
    expect(off.ok).toBe(true)
    expect(summary(off.value)).toMatch(/^AI off, 3 models \(default meta\/muse-ember\)/)
  })
  it('refuses what core would refuse, with the path of each problem', () => {
    expect(checkText('{ "enabled": true, ').errors[0]).toMatch(/^not JSON: /)
    expect(checkText(good.replace('"deny"', '"allow"')).errors).toEqual([expect.stringMatching(/^dataCollection: /)])
    expect(checkText(good.replace('"enabled": true', '"enable": true')).errors).toEqual(['enable: Unknown field.'])
    expect(checkText(good.replace('"label": "Best", "default": false', '"label": "Best", "default": true')).errors)
      .toEqual(['models: Exactly one model must be the default.'])
    expect(checkText(good.replace('0.8', '0.99')).ok).toBe(false)
    expect(checkText('[]').errors).toEqual(['(top): Must be an object.'])
  })
})

describe('render', () => {
  it('sets authservId and keeps the rest of the template as it is', () => {
    const out = render(TEMPLATE, 'mx.example.org')
    expect(out).toBe(TEMPLATE.replace('"authservId": ""', '"authservId": "mx.example.org"'))
  })
  it('refuses a template without exactly one empty authservId', () => {
    expect(() => render('{}', 'x')).toThrow(/has 0/)
  })
})

describe('the command', () => {
  it('check prints a summary, or each problem and exit 1', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-ai-site-'))
    try {
      const file = path.join(dir, 'ai.json')
      fs.writeFileSync(file, render(TEMPLATE, 'mail.example.com'))
      let r = run('check', file)
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout).toBe(`ok: ${file}: AI on, 3 models (default meta/muse-ember), efforts low medium high, authservId mail.example.com\n`)
      fs.writeFileSync(file, '{ "models": [] }')
      r = run('check', file)
      expect(r.status).toBe(1)
      expect(r.stdout).toBe('')
      expect(r.stderr).toContain(`${file}: models: `)
      r = run('check', path.join(dir, 'missing.json'))
      expect(r.status).toBe(1)
      expect(r.stderr).toContain('cannot read')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
  it('render prints the file to install, and nothing when it is bad', () => {
    let r = run('render', path.join(DEPLOY, 'ai.json.example'), 'mail.example.com')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toBe(render(TEMPLATE, 'mail.example.com'))
    r = run('render', path.join(DEPLOY, 'ai.json.example'), 'bad id!')
    expect(r.status).toBe(1)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain('authservId')
  })
  it('runs when started through a symlinked directory (/opt/boomail/current)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomail-ai-site-'))
    try {
      fs.symlinkSync(path.dirname(DEPLOY.replace(/\/$/, '')), path.join(dir, 'current'))
      const r = spawnSync(process.execPath, [path.join(dir, 'current/deploy/ai-site.js'), 'render', path.join(DEPLOY, 'ai.json.example'), 'x.example'], { encoding: 'utf8' })
      expect(r.status, r.stderr).toBe(0)
      expect(r.stdout).toBe(render(TEMPLATE, 'x.example'))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
  it('prints its usage', () => {
    expect(run('--help').stdout).toContain('usage: node ai-site.js check')
    expect(run().status).toBe(2)
    expect(run('render', 'x').status).toBe(2)
  })
})
