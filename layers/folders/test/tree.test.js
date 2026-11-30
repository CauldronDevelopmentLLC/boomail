import { describe, it, expect } from 'vitest'
import {
  defaultParent, descendants, formatSize, grandTotal, isProtected, joinPath, nameProblem, parentChoices, subtotals
} from '../lib/tree.js'
import { createFolderStore } from './fake-store.js'

const tree = await createFolderStore().listFolders({ sizes: true })
const F = tree.folders
const by = p => F.find(f => f.path === p)

describe('tree helpers', () => {
  it('joins paths', () => {
    expect(joinPath(null, 'A', '.')).toBe('A')
    expect(joinPath('INBOX', 'A', '.')).toBe('INBOX.A')
  })

  it('finds subfolders by path, not by prefix', () => {
    const extra = [...F, { ...by('INBOX.Lists'), path: 'INBOX.ListsOld', name: 'ListsOld' }]
    expect(descendants(extra, 'INBOX.Lists', '.').map(f => f.path))
      .toEqual(['INBOX.Lists.FSB', 'INBOX.Lists.IEEE', 'INBOX.Lists.IEEE.Old'])
  })

  it('checks names', () => {
    expect(nameProblem('Work', '.')).toBe('')
    expect(nameProblem('  ', '.')).toBe('empty')
    expect(nameProblem('a.b', '.')).toBe('delimiter')
    expect(nameProblem('a/b', '/')).toBe('delimiter')
    expect(nameProblem('..', '/')).toBe('dots')
  })

  it('adds subtotals over each subtree', () => {
    const s = subtotals(F, '.')
    expect(s.get('INBOX.Lists')).toEqual({ size: 71000, total: 65, unseen: 5, children: 3 })
    expect(s.get('INBOX.Lists.IEEE')).toEqual({ size: 21000, total: 25, unseen: 1, children: 1 })
    expect(s.get('INBOX.Projects').children).toBe(0)
    expect(s.get('INBOX').size).toBe(grandTotal(F).size)
  })

  it('sums every folder', () => {
    expect(grandTotal(F)).toEqual({ size: 1134000, total: 5016, unseen: 20 })
    expect(grandTotal([{ total: 1, unseen: 0 }])).toEqual({ size: 0, total: 1, unseen: 0 })
  })

  it('protects special folders and their parents', () => {
    expect(isProtected(F, by('INBOX.Sent'), '.')).toBe(true)
    expect(isProtected(F, by('INBOX'), '.')).toBe(true)
    expect(isProtected(F, by('INBOX.Lists'), '.')).toBe(false)
  })

  it('offers parents other than the folder and its subfolders', () => {
    const paths = parentChoices(F, by('INBOX.Lists'), '.').map(f => f.path)
    expect(paths).not.toContain('INBOX.Lists')
    expect(paths).not.toContain('INBOX.Lists.FSB')
    expect(paths).toContain('INBOX.Projects')
    expect(parentChoices(F, null, '.')).toBe(F)
  })

  it('puts new folders under INBOX when the others live there', () => {
    expect(defaultParent(F, '.')).toBe('INBOX')
    const flat = [{ ...by('INBOX') }, { ...by('INBOX.Projects'), path: 'Projects', parent: null, level: 0 }]
    expect(defaultParent(flat, '.')).toBe(null)
    expect(defaultParent([], '.')).toBe(null)
  })

  it('formats sizes', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(1023)).toBe('1023 B')
    expect(formatSize(1536)).toBe('1.5 KB')
    expect(formatSize(50000)).toBe('49 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(formatSize(undefined)).toBe('')
  })
})
