import { describe, it, expect } from 'vitest'
import { pageWindow } from '../../lib/list/format.js'

const text = list => list.map(n => n === 'gap' ? '...' : String(n)).join(' ')

describe('pageWindow', () => {
  it('shows every page when there are few', () => {
    expect(text(pageWindow(1, 1))).toBe('1')
    expect(text(pageWindow(2, 5))).toBe('1 2 3 4 5')
    expect(text(pageWindow(6, 11))).toBe('1 2 3 4 5 6 7 8 9 10 11')
  })

  it('at the start: first pages, the window, then the last pages', () => {
    expect(text(pageWindow(1, 178))).toBe('1 2 3 ... 176 177 178')
    expect(text(pageWindow(4, 178))).toBe('1 2 3 4 5 6 ... 176 177 178')
    expect(text(pageWindow(6, 178))).toBe('1 2 3 4 5 6 7 8 ... 176 177 178')
  })

  it('in the middle', () => {
    expect(text(pageWindow(50, 178))).toBe('1 2 3 ... 48 49 50 51 52 ... 176 177 178')
  })

  it('at the end', () => {
    expect(text(pageWindow(178, 178))).toBe('1 2 3 ... 176 177 178')
    expect(text(pageWindow(175, 178))).toBe('1 2 3 ... 173 174 175 176 177 178')
  })

  it('shows a single left-out page instead of a gap', () => {
    // 1 2 3 [4] would leave out only page 4 between 3 and 5.
    expect(text(pageWindow(7, 178))).toBe('1 2 3 4 5 6 7 8 9 ... 176 177 178')
  })

  it('clamps the current page and handles no pages', () => {
    expect(text(pageWindow(999, 20))).toBe('1 2 3 ... 18 19 20')
    expect(pageWindow(1, 0)).toEqual([])
  })
})
